import test from 'node:test'
import assert from 'node:assert/strict'
import {readdir} from 'node:fs/promises'
import { productionPrompt, assetStyleUse } from '../tavern-plugin/lib/domain/asset-production-contract.js'
import {syntheticPack} from './fixtures/asset-packs/pack.mjs'
import {validatePackManifest,packGenStyle} from '../tavern-plugin/packages/dsh-asset-library/lib/asset-packs/manifest.js'
import {combinedPrompt,registerPromptPreset,withPromptPreset} from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-presets.js'
import {composePluginImagePromptAsync} from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-assembly.js'

const templates=new URL('../tavern-plugin/presets/asset-gen/templates/',import.meta.url)
const sample=(kind,style)=>productionPrompt({kind,style,...(kind==='edit'?{outputKind:'sprite'}:{}),figure:{name:'Fixture',identityAppearance:'Silver hair',emotions:[{id:'state-01',label:'平静',guidance:'Relaxed face'}]},outfit:{label:'Daily'},emotionId:'state-01',frame:kind==='mouth'?'small':'',userPrompt:'Keep the reference design',references:[{role:'Source artwork'}]})
const CLEAN='large simple colour masses',ADDITIONS={figure:/in the style of the character reference sheet/,sheet:/reference artwork's line style/,background:/composition and colour very clean/}

const PORTABLE_STYLE='fixture.film'
const STYLE_BY_USE={figure:'Photographed in a studio',sheet:'Neutral reference sheet lighting',background:'Empty landscape',scene:'Photographed on location'}

test('画风: the CLI prompt ends with the 配图 preset text for its use; old ids read as the plugin presets; 不加画风 adds nothing',async t=>{
  t.after(registerPromptPreset({id:PORTABLE_STYLE,structure:{format:'auto',blocks:[
    {kind:'scene',title:'Scene'},
    ...Object.entries(STYLE_BY_USE).map(([usage,text])=>({kind:'style',title:usage,usage,text:`Film grain. ${text}`})),
  ]}}))
  const kinds=(await readdir(templates)).filter(file=>file.endsWith('.md')&&file!=='redraw-note.md').map(file=>file.slice(0,-3))
  for(const kind of kinds) {
    const use=assetStyleUse(kind==='edit'?'sprite':kind),bare=await sample(kind,'no-style')
    assert.doesNotMatch(bare,/Finish:|\{\{|cel-shaded|TV anime|key-visual/,kind+' carries no style text of its own')
    for(const style of [undefined,'clean','galgame-clean']) {
      const prompt=await sample(kind,style)
      assert.ok(prompt.startsWith(bare)&&prompt.includes(CLEAN),kind+' '+style+' adds the 干净低细节 text')
      for(const [other,text] of Object.entries(ADDITIONS)) assert.equal(text.test(prompt),other===use,kind+': the '+other+' addition only for that use')
    }
    assert.match(await sample(kind,'anime'),/original TV anime/)
    assert.match(await sample(kind,'polished'),/key-visual or gacha-card quality/)
    assert.equal(await sample(kind,'none'),bare,kind+' 不指定 is 不加画风')
    const full=await sample(kind,PORTABLE_STYLE),styleText=full.slice(bare.length)
    assert.ok(full.startsWith(bare)&&styleText.includes('Film grain'),kind)
    for(const [other,text] of Object.entries(STYLE_BY_USE)) assert.equal(styleText.includes(text),other===use,kind+': the '+other+' style only for that use')
  }
  await assert.rejects(()=>sample('sprite','watercolour'),/找不到画风预设/)
})

test('asset and Tavern plugin compile the same style for each picture use',async t=>{
  const style='fixture.ink'
  t.after(registerPromptPreset({id:style,positive:'ink wash',negative:'heavy outlines'}))
  for(const kind of ['sprite','settei','background','cg']) {
    const bare=await sample(kind,'no-style')
    const prepared=await composePluginImagePromptAsync(withPromptPreset({promptMode:'natural'},style),{channel:{provider:'openai'},prompt:bare,usage:assetStyleUse(kind)})
    const prompt=await sample(kind,style)
    assert.equal(prompt,combinedPrompt(prepared),kind)
    assert.match(prompt,/ink wash/)
    assert.match(prompt,/Avoid: heavy outlines/)
  }
})

test('a pack stores its default 画风 (genStyle) as a 配图 preset id; the four former ids still validate and read as presets',async()=>{
  const manifest=(await syntheticPack()).manifest
  validatePackManifest(manifest)
  for(const genStyle of ['clean','anime','polished','none','galgame-clean',PORTABLE_STYLE]) validatePackManifest({...manifest,genStyle})
  for(const genStyle of ['','Water Colour','a..b']) assert.throws(()=>validatePackManifest({...manifest,genStyle}))
  assert.deepEqual(['clean','anime','polished','none',undefined,PORTABLE_STYLE].map(packGenStyle),['galgame-clean','galgame-anime','galgame-polished','no-style','galgame-clean',PORTABLE_STYLE])
})
