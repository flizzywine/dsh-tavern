import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createChatJournalStore} from '../../tavern-plugin/lib/domain/chat-journal-store.js'
import {resolveTavernDataRoot} from '../../tavern-plugin/lib/domain/tavern-data.js'
import {createPluginHost} from './plugin-host.mjs'

const root = resolveTavernDataRoot()
const sessionId = 'frame-session'
const chatId = 'frame-chat'
const packId = '11111111-1111-4111-8111-111111111111'
const globalPackId = '22222222-2222-4222-8222-222222222222'
const ref = {kind: 'props', id: 'badge'}
await mkdir(root, {recursive: true})
await writeFile(join(root, 'sessions.json'), JSON.stringify({[sessionId]: chatId}))
const host=await createPluginHost({withTools:true,config:{stage:false}})
async function checkFrameAsset() {
  host.services.set('assetLibrary', {async getPackSnapshot({packId: requested}) {
    return {manifest: {assets: [{kind: 'props', id: requested === packId ? 'badge' : 'global-only', media: 'image'}]}}
  }})
  host.services.set('assetPackSettings', {read: () => ({values: {globalEnabledPackIds: [globalPackId]}})})
  try {
    const args = {sessionId, ref, px: 257}
    assert.deepEqual((await host.rpc('locateCardFrameAsset', args)).place, {packId, hash: 'image', size: 512})
    assert.equal((await host.rpc('locateCardFrameAsset', {...args, ref: {...ref, id: 'global-only'}})).place, null)
  } finally {
    host.services.delete('assetLibrary')
    host.services.delete('assetPackSettings')
  }
}
try {
  assert.equal(host.registeredTools.has('tavern_test_response'), false, 'automated playtesting is not a workbench tool')
  assert.equal(typeof host.registeredTools.get('tavern_validate_card')?.execute, 'function')
  assert.equal(host.services.has('tavernManagedModules'),false)
  assert.equal(host.services.has('tavernAssetCards'),false)
  assert.equal(host.services.has('tavernAssetDependencies'),false)
  const settings=await host.rpc('getTavernSettings',{})
  assert.equal(settings.modModelSlots.some(row=>row.modId==='dsh.stage'),false)
  assert.deepEqual(settings.scoringCatalog,[])
  const imported=await host.rpc('importCard',{payload:{name:'ordinary.json',text:JSON.stringify({spec:'chara_card_v2',spec_version:'2.0',data:{name:'Ordinary',first_mes:'Hello',extensions:{}}})}})
  assert.ok(imported.card.path)
  const frameCard = {name: 'Frame', first_mes: 'Hello', extensions: {dsh_tavern: {
    schemaVersion: 1, assetBindings: {boundPackIds: [packId]}, pages: [{id: 'status', label: 'Status', html: '<p>Status</p>'}]
  }}}
  const frameImport = await host.rpc('importCard', {payload: {name: 'frame.json', text: JSON.stringify({spec: 'chara_card_v2', spec_version: '2.0', data: frameCard})}})
  await createChatJournalStore({dataRoot: root}).update(chatId, () => ({
    id: chatId, sessionId, mode: 'story', cardPath: frameImport.card.path, _storageRevision: 1,
    backgroundConfigVersion: 1, conversationFeaturesVersion: 1, cardDefinitionSnapshot: frameCard,
    messages: [{role: 'assistant', turn: 1, text: 'Hello', sourceText: 'Hello'}]
  }))
  await checkFrameAsset()
  assert.equal(host.services.get('tavernStageControl').status(), 'disabled')
  assert.ok(await host.rpc('listCards',{}))
  assert.equal(host.services.get('tavern').modHostApi,null)
  const background=await host.rpc('getBackgroundRuns',{sessionId:'ordinary'})
  assert.equal(background.catalog.some(row=>row.task==='stage-director'),false)
  await assert.rejects(host.rpc('getStageDirection',{sessionId:'ordinary'}),/未知方法/)
  const clientAssets=host.services.get('tavernClientAssets')
  const overlay='/api/dsh-tavern/client-assets/skin-overlay.mjs'
  assert.equal(await clientAssets.read(overlay),undefined)
  const control=host.services.get('tavernStageControl')
  for(let cycle=0;cycle<(process.env.DSH_TEST_STAGE_UNAVAILABLE ? 0 : 2);cycle++) {
    await control.enable(() => import('../../tavern-plugin/packages/dsh-tavern-stage/lib/runtime.js'))
    assert.equal(control.status(),'ready')
    assert.ok((await clientAssets.read(overlay)).body.length)
    assert.ok(host.services.get('tavernAssetCards'))
    assert.ok(host.services.get('tavernManagedModules'))
    assert.equal((await host.rpc('getTavernSettings',{})).modModelSlots.some(row=>row.modId==='dsh.stage'),true)
    assert.ok((await host.rpc('managedModsList',{}, {origin:'http://localhost:3081'})).mods.length)
    assert.deepEqual((await host.rpc('readCardPages', {sessionId})).pages.map(page => page.id), ['status'])
    await checkFrameAsset()
    await control.disable()
    assert.equal(control.status(),'disabled')
    assert.equal(await clientAssets.read(overlay),undefined)
    assert.equal(host.services.has('tavernAssetCards'),false)
    assert.equal(host.services.has('tavernManagedModules'),false)
    assert.equal((await host.rpc('getTavernSettings',{})).modModelSlots.some(row=>row.modId==='dsh.stage'),false)
    await assert.rejects(host.rpc('getStageDirection',{sessionId:'ordinary'}),/未知方法/)
    assert.ok(await host.rpc('listCards',{}))
  }
  console.log('core without stage completed')
} finally {await host.dispose()}
