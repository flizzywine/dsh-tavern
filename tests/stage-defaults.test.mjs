import test from 'node:test'
import assert from 'node:assert/strict'
import { cardExtension } from './fixtures/asset-packs/pack.mjs'
import { validateCardStage, effectiveCardStage, cardStageSkin } from '../tavern-plugin/lib/domain/card-stage-settings.js'
import { withoutPlayerChoices } from '../tavern-plugin/lib/domain/card-export-settings.js'
import { defaultAssetEngineSettings, validateAssetEngineSettings } from '../tavern-plugin/lib/domain/asset-engine-settings.js'
import { cardBubbleConfig } from '../tavern-plugin/packages/dsh-tavern-stage/lib/card-stage.js'

const on = (engine, keys) => ({...engine, stageToggles:{...engine.stageToggles, ...Object.fromEntries(keys.map(key => [key, true]))}})
const mode = (extension, engine) => { const value = effectiveCardStage(extension, engine); return [value.dialogue, value.stage] }

test('对话气泡 and 舞台模式 default off globally: an ordinary card has no stage, a declaring card does; stage cores stay on', () => {
  const ext = cardExtension()
  const engine = defaultAssetEngineSettings()
  assert.deepEqual(engine.stageToggles, {dialogue:false,voice:true,stage:false})
  assert.deepEqual(mode(ext, engine), [false, false])
  assert.equal(effectiveCardStage({...ext, stage:{dialogue:true}}, engine).stage, false, 'bubbles alone never enable stage')
  const declared = {...ext, stage:{dialogue:true, stage:true}}
  assert.equal(effectiveCardStage(declared, engine).stage, true)
  assert.deepEqual(mode({...ext, stage:{stage:true}}, engine), [false, true], 'the stage holds without bubbles')
  // Settings saved before the global layer existed read as 全局关闭; saved switches round-trip unchanged.
  const { dialogue: _dialogue, stage: _stage, ...older } = engine.stageToggles
  assert.deepEqual(validateAssetEngineSettings({...structuredClone(engine), stageToggles:older}).stageToggles, engine.stageToggles)
  const saved = on(engine, ['dialogue', 'stage'])
  assert.deepEqual(validateAssetEngineSettings(structuredClone(saved)).stageToggles, saved.stageToggles)
  assert.equal(cardBubbleConfig({extensions:{dsh_tavern:ext}}, engine).enabled, false)
  assert.equal(cardBubbleConfig({extensions:{dsh_tavern:declared}}, engine).enabled, true)
})

test('single stage declaration owns both modes and takes precedence over legacy flags',()=>{
 for(const enabled of [true,false]){
  const stage={enabled,dialogue:!enabled,stage:!enabled}
  validateCardStage(stage)
  const effective=effectiveCardStage({stage})
  assert.equal(effective.dialogue,enabled);assert.equal(effective.stage,enabled)
 }
 assert.throws(()=>validateCardStage({enabled:'true'}))
 assert.equal(effectiveCardStage({stage:{dialogue:true}}).dialogue,true)
 assert.equal(effectiveCardStage({stage:{dialogue:true}}).stage,false)
 assert.equal(cardBubbleConfig({extensions:{dsh_tavern:{schemaVersion:1,assetBindings:{boundPackIds:[]},stage:{enabled:true}}}},defaultAssetEngineSettings()).stage.enabled,true)
})

test('removed built-in skins (gothic, magical): saved selections still load and are drawn as classic',()=>{
 const engine=defaultAssetEngineSettings(),preset={format:'dsh-dialogue-theme',schemaVersion:1,id:'night',name:'夜',style:{theme:'magical'}}
 const saved=validateAssetEngineSettings({...structuredClone(engine),dialogueTheme:'gothic',dialogueThemes:[preset]})
 assert.equal(saved.dialogueTheme,'classic');assert.equal(saved.dialogueThemes[0].style.theme,'classic')
 assert.doesNotThrow(()=>validateCardStage({defaultSkin:'gothic',skinChoice:'magical'}))
 assert.deepEqual(cardStageSkin({stage:{defaultSkin:'gothic',skinChoice:'magical'}},engine),{skin:'classic',fallback:'classic'})
 assert.throws(()=>validateCardStage({defaultSkin:'nope'}))
})

test('使用舞台 is four-state: the card declaration is its card layer, 本卡关闭 > 全局开启 > 本卡开启 > 全局关闭', () => {
  const ext = cardExtension(), off = defaultAssetEngineSettings(), global = on(off, ['dialogue', 'stage'])
  const card = enabled => ({...ext, stage:{enabled}})
  assert.deepEqual(mode(card(true), off), [true, true], '本卡开启 with the global switch off')
  assert.deepEqual(mode(card(false), global), [false, false], '本卡关闭 wins over 全局开启')
  assert.deepEqual(mode(ext, global), [true, true], 'a card that declares nothing follows 全局开启')
  assert.deepEqual(mode(ext, off), [false, false], 'and 全局关闭')
  assert.deepEqual(mode({...ext, stage:{dialogue:true, stage:false}}, global), [true, false], 'an older card\'s stage:false is 本卡关闭 of 舞台模式')
  assert.deepEqual(mode(ext, on(off, ['stage'])), [false, true], '舞台模式 does not need 对话气泡')
  // an ordinary card (no dsh_tavern extension) never gets a stage from the global layer.
  assert.deepEqual(mode(null, global), [false, false])
  assert.equal(cardBubbleConfig({extensions:{dsh_tavern:ext}}, global).stage.enabled, true)
  assert.equal(cardBubbleConfig({name:'plain'}, global).enabled, false)
})
