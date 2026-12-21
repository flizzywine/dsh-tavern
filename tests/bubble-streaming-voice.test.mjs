import test from 'node:test'
import assert from 'node:assert/strict'
import {createBubbleStream,parseBubbles,packSpeechInput,bubbleCharacter} from '../tavern-plugin/src/client/bubble-line.cjs'
import {cardBubbleConfig} from '../tavern-plugin/packages/dsh-tavern-stage/lib/card-stage.js'
import {syntheticPack,cardExtension,FIGURE_ID} from './fixtures/asset-packs/pack.mjs'
import {stageEnabledEngineSettings} from './helpers/stage-enabled-settings.mjs'

test('foreign speech waits for the shared fifth field and survives every character split',()=>{
  const parser=createBubbleStream({language:'ja'}), events=[]
  for(const char of '@bubble:lin_yue|林月|喜悦|[你好，今天好吗？]')events.push(...parser.feed(char))
  assert.deepEqual(events,[])
  for(const char of '|[こんにちは、きょうはどう？]\n')events.push(...parser.feed(char))
  events.push(...parser.finish());assert.deepEqual(parser.finish(),[])
  assert.equal(events.filter(row=>row.type==='say').map(row=>row.say).join(''),'こんにちは、きょうはどう？')
  assert.equal(events.filter(row=>row.type==='sub').at(-1).sub,'你好，今天好吗？')
  assert.deepEqual(parser.segments.map(row=>row.sub),[null,'你好，今天好吗？'])
})
// 新人物 → 创建人物 without a picture: an enabled figure whose default outfit has no 立绘 still speaks its lines.
test('an enabled figure without any 立绘 is the speaker of its line and gets voice input',async()=>{
  const pack=await syntheticPack(),extension=cardExtension(),engine=stageEnabledEngineSettings(),id='55555555-5555-4555-8555-555555555555'
  extension.assetBindings.boundPackIds=[pack.manifest.id]
  pack.manifest.figures.push(id)
  pack.figures[id]={schemaVersion:1,id,name:'美树沙耶香',aliases:['沙耶香'],enabled:true,appearance:'sprite',recall:{mode:'keyword'},emotions:[{id:'calm'}],heightCm:150,
    voice:structuredClone(pack.figures[FIGURE_ID].voice),outfits:[{key:'default',label:'默认',enabled:true,defaultEmotion:'calm',recall:{mode:'keyword',keywords:['沙耶香']}}]}
  const config=cardBubbleConfig({extensions:{dsh_tavern:extension}},engine,[pack]),row=config.characters.find(r=>r.ref?.figureId===id)
  assert.ok(row?.voice,'the figure without a picture keeps its voice in the cast')
  const [segment]=parseBubbles('@bubble:'+row.alias+'|沙耶香||[今天也要加油哦。]',false)
  const speaker=bubbleCharacter(config,segment)
  assert.equal(speaker?.ref.figureId,id)
  assert.deepEqual(packSpeechInput(segment,config,speaker,null),{text:'今天也要加油哦。',mood:'calm'})
})
