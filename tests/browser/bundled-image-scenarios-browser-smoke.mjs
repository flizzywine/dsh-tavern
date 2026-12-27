import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {parse} from 'acorn'
import {chromium} from 'playwright'
import {browserReactScript} from '../fixtures/browser-react.mjs'
import {DEFAULT_MODULAR_TEMPLATE,GALGAME_STYLE_PRESETS} from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-presets.js'
import {normalizePromptEntries} from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-entries.js'
import {normalizePromptStructure} from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-structure.js'
import {listTemplateModules} from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/template-modules.js'
const source=await readFile(new URL('../../tavern-plugin/packages/dsh-tavern-image-bundled/client.js',import.meta.url),'utf8')
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==','base64')
const clone=value=>JSON.parse(JSON.stringify(value))
const state={config:{promptSystem:'worldbook',imageEnabled:true,imageBackend:'openai',activeImageChannel:'test',imageDisplayPosition:'inline',imageDisplayWidth:220,promptDefaultEditable:true,promptWorkbench:true,promptWorkbenchDraw:true,storyImageBackgroundAvailable:true,storyImageBackgroundOnReply:true,promptDefault:clone(DEFAULT_MODULAR_TEMPLATE),promptPresets:[],promptPresetLibrary:[...clone(GALGAME_STYLE_PRESETS),{id:'sheet.flat',name:'平涂设定',positive:'flat sheet',source:'sheet',registered:true}],promptEntries:[],promptEntryLimit:1000,promptPresetLimit:200,promptRevision:'1',promptModuleTypes:listTemplateModules(),imageChannels:[{id:'test',provider:'openai',name:'本地验证',model:'test',options:{}}]},definitions:{revision:'1',characters:[],outfits:[]},outfits:[],workflows:[],tasks:[],imageProviders:[{id:'openai',label:'OpenAI 兼容'}],worldbookFormat:'natural',worldbookBooks:[]}
const patches=[],errors=[]
state.workflows.push({id:'story-comfy',label:'分镜工作流',enabled:true},{id:'disabled-comfy',label:'已停用工作流',enabled:false})
const executablePath=[process.env.DSH_BROWSER_EXECUTABLE,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(path=>path&&existsSync(path))||chromium.executablePath()
const browser=await chromium.launch({headless:true,executablePath})
try{
 const page=await browser.newPage({viewport:{width:1280,height:1000}});page.setDefaultTimeout(6000)
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url()),path=u.pathname.replace('/plugins/dsh-tavern-image',''),method=route.request().method()
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root" style="width:880px;padding:20px"></div><div id="host" style="width:880px;padding:20px"></div>'})
  if(u.pathname==='/sample.png')return route.fulfill({contentType:'image/png',body:png})
  if(u.pathname==='/portrait.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="320"><rect width="160" height="320" fill="#345"/></svg>'})
  let response={ok:true}
  if(path==='/state')response=clone(state)
  else if(path==='/config'){
   const patch=route.request().postDataJSON().config;patches.push(clone(patch));Object.assign(state.config,patch)
   if(patch.promptDefault)state.config.promptDefault={...patch.promptDefault,structure:normalizePromptStructure(patch.promptDefault.structure)}
   if(patch.promptEntries)state.config.promptEntries=normalizePromptEntries(patch.promptEntries)
   state.config.promptRevision=String(Number(state.config.promptRevision)+1);response={ok:true,state:clone(state)}
  }else if(path==='/history')response={ok:true,jobs:[]}
  else if(path==='/tasks')response={tasks:[]}
  else if(u.pathname.endsWith('/tools-enabled'))response={ok:true,enabled:false}
  else if(path==='/worldbook')response={ok:true,worldbookFormat:'natural',worldbookBooks:[]}
  else if(path==='/worldbook-library')response={ok:true,books:[]}
  await route.fulfill({contentType:'application/json',body:JSON.stringify(response)})
 })
 await page.goto('http://image-scenarios.test/')
 await page.addScriptTag({content:await browserReactScript()})
 await page.addScriptTag({content:'window.__ModuleLoader__={load(spec){window.__plugin=spec.factory(name=>modules[name])}};'})
 await page.addScriptTag({content:source})
 await page.evaluate(()=>{
  let Settings,Placement,Overlay
  window.__plugin.apply({slots:{inject(name,install){return install()},register(spec,component){if(spec.name==='settings.section')Settings=component;if(spec.id==='dsh-tavern-image-placement')Placement=component;if(spec.id==='dsh-tavern-image-overlay')Overlay=component;return()=>{}}},inject(){}})
  const h=modules.react.createElement;modules['react-dom/client'].createRoot(document.querySelector('#root')).render(h(modules.react.Fragment,null,h(Settings),h(Placement),h(Overlay)))
 })
 const channel=page.getByRole('combobox',{name:'生图渠道',exact:true})
 assert.equal(await channel.inputValue(),'channel/test')
 await page.getByText('高级选项',{exact:true}).click()
 await page.locator('summary').filter({hasText:'正文联动'}).click()
 const backgroundToggle=page.getByRole('switch',{name:'并入后台任务'})
 const backgroundHint=await backgroundToggle.evaluate(node=>document.getElementById(node.getAttribute('aria-describedby')).textContent)
 assert.match(backgroundHint,/正文定稿后开始规划，可与变量结算同时进行/)
 assert.equal(await page.getByRole('button',{name:'生图工作台',exact:true}).count(),0)
 await page.locator('summary').filter({hasText:'图片显示'}).click()
 await page.addStyleTag({content:'.dsh-tavern-assistant {display:flex;flex-direction:column} .dsh-tavern-illustration {display:flex;flex-direction:column;align-items:flex-start} .fork-bubbles {display:flex;flex-direction:column;gap:.8em} .fork-bubble {display:flex;gap:.8em} .fork-bubble-avatar {width:56px;height:56px} .dsh-tavern-assistant .fork-bubbles > * {content-visibility:auto;contain-intrinsic-size:auto 120px}'})
 await page.evaluate(()=>{
  const row=document.createElement('article')
  row.id='width-fixture';row.className='dsh-tavern-assistant';row.setAttribute('data-chat-turn','1')
  row.style.width='min(760px, 100%)'
  const prose = '<div class="fork-bubbles"><div class="dsh-tavern-colored-markdown"><div class="markdown">'
    + Array.from({length:9},(_,index)=>'<p>第 '+(index+1)+' 段。'+'灯光落在雨夜站台上，车窗后的旅人安静地望向铁轨。'.repeat(4)+'</p>').join('')
    + '</div></div></div>'
  row.innerHTML='<div data-dsh-script-media="ready-image"><div><figure class="dsh-tavern-illustration" data-kind="dsh-tavern-image/image" data-dti-plan-align="right" data-dti-plan-width="42" data-dti-plan-wrap="side"><button class="dsh-tavern-image-preview" type="button"><img src="/sample.png" alt="宽度验证"></button><figcaption>月台灯光</figcaption><div class="dsh-tavern-image-actions"><button>重画例图</button></div></figure></div></div>'+prose
  document.body.append(row)
 })
 await page.waitForFunction(()=>document.querySelector('#width-fixture img').naturalWidth>0)
 const inlinePicture=page.locator('#width-fixture img')
 const displayConfig=page.getByLabel('正文图片布局')
 await displayConfig.selectOption('agent')
 await page.waitForFunction(()=>document.querySelector('#width-fixture figure').style.getPropertyValue('--dti-inline-width')==='42%')
 assert.equal(await page.locator('#width-fixture figure').getAttribute('data-dti-inline-layout'),'right')
 assert.equal(await page.getByRole('button',{name:'在正文调整',exact:true}).count(),0)
 assert.equal(await page.getByRole('switch',{name:'文字环绕图片'}).count(),0)
 await page.locator('summary').filter({hasText:'Agent 布局提示词'}).click()
 const notes=page.getByLabel('附加版式偏好')
 await notes.fill('关键揭示改用宽图。')
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),notes.blur()])
 assert.equal(state.config.imageDisplayAgentNotes,'关键揭示改用宽图。')
 await page.locator('summary').filter({hasText:'生成设置'}).click()
 const quickSize=page.getByRole('group',{name:'快速切换画幅'})
 const landscape=quickSize.getByRole('button',{name:'横图'})
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),landscape.click()])
 assert.equal(state.config.imageStoryResolution,'1216x832')
 const resolution=page.getByLabel('自定义分辨率')
 await resolution.fill('1280×720')
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),resolution.press('Enter')])
 assert.equal(state.config.imageStoryResolution,'1280x720')
 const negatives=page.getByRole('switch',{name:/生成并使用负面提示词/})
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),negatives.click()])
 assert.equal(state.config.negativePromptEnabled,false)
 await page.waitForFunction(()=>getComputedStyle(document.querySelector('#width-fixture figure')).float==='right')
 await page.evaluate(()=>{
  const row=document.createElement('article')
  row.id='agent-center-wrap-fixture'
  row.className='dsh-tavern-assistant'
  row.style.width='min(1012px, 100%)'
  row.innerHTML='<figure class="dsh-tavern-illustration" style="align-items:stretch" data-kind="dsh-tavern-image/image" data-dti-plan-align="center" data-dti-plan-wrap="both" data-dti-plan-width="50">'
   +'<div data-dti-inline-picture><div class="dti-inline-picture-frame"><img src="/portrait.svg" alt="居中竖图"></div></div></figure>'
   +'<div class="markdown"><p>'+'灯光落在雨夜站台上，车窗后的旅人安静地望向铁轨。'.repeat(8)+'</p></div>'
  document.body.append(row)
 })
 const centeredPicture=page.locator('#agent-center-wrap-fixture')
 // The wrap attribute can appear before ResizeObserver updates the reserved height for the new image width.
 await page.waitForFunction(()=>{
  const figure=document.querySelector('#agent-center-wrap-fixture figure[data-dti-inline-wrap=both]')
  const image=figure?.querySelector('img')
  return image?.naturalHeight>0 && parseFloat(figure.style.getPropertyValue('--dti-center-overlap'))===Math.ceil(figure.getBoundingClientRect().height)
 })
 const centered=await centeredPicture.evaluate(row=>{
  const figure=row.querySelector('figure'),photo=figure.querySelector('img').getBoundingClientRect()
  const range=document.createRange()
  range.selectNodeContents(row.querySelector('p'))
  const lines=[...range.getClientRects()].filter(line=>line.top<photo.bottom&&line.bottom>photo.top)
  return { width:photo.width, reserved:parseFloat(figure.style.getPropertyValue('--dti-center-width')),
   left:lines.some(line=>line.right<=photo.left), right:lines.some(line=>line.left>=photo.right),
   overlap:lines.some(line=>line.left<photo.right-1&&line.right>photo.left+1) }
 })
 assert.ok(Math.abs(centered.width-centered.reserved)<1&&centered.left&&centered.right&&!centered.overlap,JSON.stringify(centered))
 await centeredPicture.evaluate(row=>{ row.style.width='460px' })
 await centeredPicture.locator('figure:not([data-dti-inline-wrap])').waitFor()
 assert.ok(await centeredPicture.evaluate(row=>row.querySelector('p').getBoundingClientRect().top>=row.querySelector('img').getBoundingClientRect().bottom))
 await centeredPicture.evaluate(row=>row.remove())
 await page.evaluate(()=>{
  const row=document.createElement('article')
  row.id='agent-auto-wrap-fixture'
  row.className='dsh-tavern-assistant'
  row.style.width='min(600px, 100%)'
  row.innerHTML='<figure class="dsh-tavern-illustration" data-kind="dsh-tavern-image/image" data-dti-plan-align="center" data-dti-plan-wrap="auto" data-dti-plan-width="42"><button class="dsh-tavern-image-preview"><img src="/portrait.svg" alt="竖图"></button></figure>'
   +'<div class="markdown"><p>「找到了吗？」楼下有人问。</p><p>'+'修理工沿着钥匙的边缘慢慢清理积灰，灯光照在露出的铜齿上。'.repeat(7)+'</p><p>门铃忽然响了。</p></div>'
  document.body.append(row)
 })
 await page.waitForFunction(()=>{
  const image=document.querySelector('#agent-auto-wrap-fixture img')
  return image.naturalHeight===320 && image.closest('figure').dataset.dtiInlineWrap==='side' && image.getBoundingClientRect().width<=234
 })
 const autoWrap=await page.locator('#agent-auto-wrap-fixture').evaluate(row=>{
  const photo=row.querySelector('img').getBoundingClientRect(), [question,prose,next]=row.querySelectorAll('p')
  const sideLines=paragraph=>{
   const range=document.createRange();range.selectNodeContents(paragraph)
   return [...range.getClientRects()].filter(line=>line.right<=photo.left&&line.top<photo.bottom&&line.bottom>photo.top).length
  }
  return { question:sideLines(question), side:sideLines(prose), width:photo.width,
   gap:next.getBoundingClientRect().top-prose.getBoundingClientRect().bottom }
 })
 assert.ok(autoWrap.question>0 && autoWrap.side>=3 && autoWrap.width<=234 && autoWrap.gap<70,JSON.stringify(autoWrap))
 const desktopPicture = page.locator('#agent-auto-wrap-fixture')
 const desktopWidth = async width => {
  await desktopPicture.evaluate((row, width) => { row.style.width = width + 'px' }, width)
  return desktopPicture.evaluate(async row => {
   for (let frame = 0; frame < 4; frame++) await new Promise(resolve => requestAnimationFrame(resolve))
   const figure = row.querySelector('figure')
   return { wrap: figure.dataset.dtiInlineWrap, align: figure.dataset.dtiInlineLayout, width: figure.querySelector('img').getBoundingClientRect().width }
  })
 }
 const sidebarOpen = await desktopWidth(573)
 assert.equal(sidebarOpen.wrap,'side')
 assert.ok(sidebarOpen.width>=184,JSON.stringify(sidebarOpen))
 const oneSidebarClosed = await desktopWidth(680)
 const sidebarsClosed = await desktopWidth(1080)
 for (const size of [oneSidebarClosed, sidebarsClosed]) {
  assert.equal(size.wrap,sidebarOpen.wrap)
  assert.equal(size.align,sidebarOpen.align)
 }
 assert.ok(sidebarOpen.width < oneSidebarClosed.width && oneSidebarClosed.width < sidebarsClosed.width
  && sidebarsClosed.width <= sidebarOpen.width * 1.19)
 assert.deepEqual(await desktopWidth(573),sidebarOpen)
 const portraitNarration=desktopPicture.locator('p').nth(1)
 const fullNarration=await portraitNarration.textContent()
 await portraitNarration.evaluate(paragraph=>{ paragraph.textContent=paragraph.textContent.slice(0,145) })
 await desktopPicture.locator('figure').evaluate(figure=>{
  Object.assign(figure.dataset,{dtiPlanAlign:'right',dtiPlanWrap:'side'})
 })
 const compactPortrait=await desktopWidth(600)
 assert.ok(compactPortrait.wrap==='side' && compactPortrait.width<220,JSON.stringify(compactPortrait))
 await portraitNarration.evaluate((paragraph,text)=>{ paragraph.textContent=text },fullNarration)
 await desktopPicture.locator('figure').evaluate(figure=>{
  Object.assign(figure.dataset,{dtiPlanAlign:'center',dtiPlanWrap:'auto'})
 })
 await desktopPicture.evaluate(row => { row.style.width = 'min(600px, 100%)' })
 await page.evaluate(()=>{
  const standalone=document.createElement('article')
  standalone.id='agent-standalone-fixture'
  standalone.className='dsh-tavern-assistant'
  standalone.style.width='min(1240px, 100%)'
  standalone.innerHTML=[['left','none',70],['right','side',42],['left','side',55]].map(([align,wrap,width])=>
   `<figure class="dsh-tavern-illustration" data-kind="dsh-tavern-image/image" data-dti-plan-align="${align}" data-dti-plan-wrap="${wrap}" data-dti-plan-width="${width}"><button class="dsh-tavern-image-preview"><img src="/sample.png" alt="测试插图"></button></figure>`
  ).join('<blockquote>「我去关门。」</blockquote>')
  document.body.append(standalone)
 })
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('#agent-standalone-fixture figure')).every(item=>item.hasAttribute('data-dti-agent-independent')))
 const standalone=await page.locator('#agent-standalone-fixture figure').evaluateAll(items=>items.map(item=>{
  const box=item.getBoundingClientRect(),image=item.querySelector('img').getBoundingClientRect()
  return {wrap:item.dataset.dtiInlineWrap, align:Math.abs(image.left-box.left)<1?'left':Math.abs(image.right-box.right)<1?'right':'center',
   width:item.style.getPropertyValue('--dti-inline-width'), rendered:image.width}
 }))
 assert.deepEqual(standalone.map(({align,wrap,width})=>({align,wrap,width})),
  [['left','70%'],['right','520px'],['left','520px']].map(([align,width])=>({wrap:undefined,align,width})))
 assert.ok(standalone.slice(1).every(image=>image.rendered>=500 && image.rendered<=520))
 await page.evaluate(()=>{
  const row=document.createElement('article')
  row.id='agent-stage-fixture';row.className='dsh-tavern-assistant'
  row.style.width='min(740px, 100%)'
  const figure='<figure class="dsh-tavern-illustration" data-kind="dsh-tavern-image/image" data-dti-plan-align="right" data-dti-plan-width="36" data-dti-plan-wrap="side"><button class="dsh-tavern-image-preview"><img src="/sample.png" alt="车站插图"></button></figure>'
  const narration='<div class="fork-stage-markdown"><div class="dsh-tavern-colored-markdown">'+
   ['「车来了吗？」','灯光从车站斑驳的玻璃斜照进来。','雨声沿着屋檐落在石阶边。','她把纸袋搂近了一些。',
    '铁轨尽头的红灯闪了两下。','站钟的指针缓缓跳过一格。','一阵风掀动门旁的海报。','墙上的影子慢慢移向窗边。'].map(text=>'<p>'+text+'</p>').join('')+'</div></div>'
  const bubble='<div class="fork-stage-paragraph"><div class="fork-bubble"><span class="fork-bubble-avatar"><img src="/sample.png" alt="头像"></span><div>灯亮了。 <button>播放语音</button></div></div></div>'
  row.innerHTML=figure+'<div class="fork-bubbles">'+narration+bubble+'</div>'+figure+'<div class="fork-bubbles">'+bubble+narration+'</div>'
  document.body.append(row)
 })
 await page.waitForFunction(()=>document.querySelector('#agent-stage-fixture .fork-stage-markdown').dataset.dtiWrapProse==='side')
 const stageLayout=await page.locator('#agent-stage-fixture').evaluate(row=>{
  const [wrapped, standalone]=row.querySelectorAll('figure')
  const group=wrapped.nextElementSibling
  const text=group.querySelector('p').firstChild
  const range=document.createRange()
  range.setStart(text,0);range.setEnd(text,text.length)
  const picture=wrapped.getBoundingClientRect()
  const bubble=group.querySelector('.fork-bubble').getBoundingClientRect()
  return {
   narrationWraps:[...range.getClientRects()].some(line=>line.top<picture.bottom && line.right<picture.left),
   bubbleFullWidth:Math.abs(bubble.width-row.getBoundingClientRect().width)<1,
   bubbleClearsImage:bubble.top>=picture.bottom,
   bubbleFirstKeepsSide:!standalone.dataset.dtiInlineWrap && standalone.dataset.dtiInlineLayout==='right',
  }
 })
 assert.deepEqual(stageLayout,{narrationWraps:true,bubbleFullWidth:true,bubbleClearsImage:true,bubbleFirstKeepsSide:true})
 await page.evaluate(()=>{
  const frame=document.createElement('div')
  frame.id='narrow-skin-frame'
  frame.style.cssText='width:760px;max-width:100%;overflow:clip;color-scheme:dark;background:#282535'
  const row=document.createElement('article')
  row.className='dsh-tavern-assistant'
  row.style.width='1100px'
  const passage=(id,text)=>'<div id="'+id+'" class="dsh-tavern-colored-markdown"><div class="markdown"><p>'+text+'</p></div></div>'
  row.innerHTML='<figure class="dsh-tavern-illustration" data-kind="dsh-tavern-image/image" data-dti-plan-align="right" data-dti-plan-width="46" data-dti-plan-wrap="side"><button class="dsh-tavern-image-preview"><img src="/portrait.svg" alt="夜间温室"></button></figure>'
   + passage('first-beat','温室的灯亮了，玻璃上的水珠沿着窗框慢慢滑下来。'.repeat(2))
   + '<div class="fork-bubbles"><div class="fork-stage-markdown">'+passage('second-beat','地面反射出门外昏黄的灯光。')+'</div>'
   + '<div class="fork-stage-paragraph"><div class="fork-bubble"><div>「我去关窗。」</div></div></div>'
   + '<div class="fork-stage-markdown">'+passage('third-beat','她把靠窗的盆栽移到桌上，短叶碰到了挂在窗台上的木尺。'.repeat(3))+'</div></div>'
  frame.append(row)
  document.body.append(frame)
 })
 await page.waitForFunction(()=>document.querySelector('#narrow-skin-frame figure').dataset.dtiInlineWrap==='side')
 const skin=page.locator('#narrow-skin-frame')
 for(const scheme of ['dark','light']){
  await skin.evaluate((frame,scheme)=>{frame.style.colorScheme=scheme},scheme)
  const positions=await skin.evaluate(frame=>{
   const image=frame.querySelector('figure img').getBoundingClientRect()
   const alongside=id=>{
    const range=document.createRange()
    range.selectNodeContents(frame.querySelector(id+' p'))
    return [...range.getClientRects()].some(line=>line.top<image.bottom&&line.bottom>image.top&&line.right<=image.left)
   }
   const bubble=frame.querySelector('.fork-bubble').getBoundingClientRect()
   return {imageContained:image.right<=frame.getBoundingClientRect().right+1,
    first:alongside('#first-beat'),second:alongside('#second-beat'),third:alongside('#third-beat'),
    bubbleClearOfPixels:bubble.right<=image.left || bubble.top>=image.bottom}
  })
  assert.deepEqual(positions,{imageContained:true,first:true,second:true,third:true,bubbleClearOfPixels:true},scheme)
 }
 await skin.evaluate(frame=>{frame.style.width='390px'})
 await page.waitForFunction(()=>!document.querySelector('#narrow-skin-frame figure').dataset.dtiInlineWrap)
 await skin.evaluate(frame=>frame.remove())
 await page.evaluate(()=>{
  const row=document.createElement('article')
  row.id='agent-nearby-prose-fixture';row.className='dsh-tavern-assistant';row.style.width='min(1020px, 100%)'
  const picture=(align,id)=>`<figure id="${id}" class="dsh-tavern-illustration" data-kind="dsh-tavern-image/image" data-dti-plan-align="${align}" data-dti-plan-width="42" data-dti-plan-wrap="side"><button class="dsh-tavern-image-preview"><img src="/sample.png" alt="车站插图"></button></figure>`
  const bubble='<div class="fork-bubbles"><div class="fork-bubble"><div>到站了。 <button>播放语音</button></div></div></div>'
  row.innerHTML=picture('left','short-prose-picture')+'<p>灯光从斑驳的玻璃斜照进来。</p>'+bubble+
   '<div class="markdown"><p>雨声顺着屋檐落在石阶边。她把纸袋搂近一些，看着车站门前的海报被风轻轻掀动。</p></div>'+
   '<div data-dsh-script-media="ready-image"><div>'+picture('right','preceding-prose-picture')+'</div></div>'+bubble
  document.body.append(row)
 })
 const nearby=page.locator('#agent-nearby-prose-fixture')
 await nearby.locator('img').evaluateAll(images=>Promise.all(images.map(image=>image.decode())))
 // The pair can be marked before the image loads. Wait for its measured height to reach the prose layout.
 await page.waitForFunction(()=>{
  const right=document.querySelector('#preceding-prose-picture')
  const height=Math.ceil(right.getBoundingClientRect().height)
  return document.querySelector('#short-prose-picture').dataset.dtiInlineWrap==='side' &&
   right.hasAttribute('data-dti-picture-pair') && height>0 &&
   right.style.getPropertyValue('--dti-pair-height')===height+'px'
 })
 const nearbyGeometry=await nearby.evaluate(row=>{
  const bounds=row.getBoundingClientRect(), [leftImage,rightImage]=[...row.querySelectorAll('img')].map(el=>el.getBoundingClientRect())
  const [short,previous]=[...row.querySelectorAll('p')].map(el=>{
   const range=document.createRange();range.selectNodeContents(el);return range.getBoundingClientRect()
  })
  const bubbles=[...row.querySelectorAll('.fork-bubble')].map(el=>el.getBoundingClientRect())
  return {
   leftAligned:Math.abs(leftImage.left-bounds.left)<1,leftTextBeside:short.left>=leftImage.right && short.top<leftImage.bottom && short.bottom>leftImage.top,
   rightAligned:Math.abs(rightImage.right-bounds.right)<1,rightTextBeside:previous.right<=rightImage.left && previous.top<rightImage.bottom && previous.bottom>rightImage.top,
   imagesLarger:leftImage.width>400 && rightImage.width>400,
   bubblesClear:bubbles.every((bubble,index)=>Math.abs(bubble.width-bounds.width)<1 && bubble.top>=[leftImage,rightImage][index].bottom),
  }
 })
 assert.deepEqual(nearbyGeometry,{leftAligned:true,leftTextBeside:true,rightAligned:true,rightTextBeside:true,imagesLarger:true,bubblesClear:true})
 await page.evaluate(()=>{
  const row=document.createElement('article')
  row.id='story-image-spacing-fixture';row.className='dsh-tavern-assistant';row.style.width='760px'
  const picture=(align,wrap,width,src)=>`<figure class="dsh-tavern-illustration" data-kind="dsh-tavern-image/image" data-dti-plan-align="${align}" data-dti-plan-width="${width}" data-dti-plan-wrap="${wrap}"><button class="dsh-tavern-image-preview"><img src="${src}" alt="测试插图"></button></figure>`
  row.innerHTML=picture('right','side',40,'/portrait.svg')+'<p>温室的灯亮了，玻璃上的水珠沿着窗框慢慢滑下来。</p>'
   +'<div data-dsh-script-media="ready-image"><div>'+picture('center','none',75,'/sample.png')+'</div></div>'
  document.body.append(row)
 })
 const spaced=page.locator('#story-image-spacing-fixture')
 await page.waitForFunction(()=>{
  const [first,second]=document.querySelectorAll('#story-image-spacing-fixture figure')
  return first.dataset.dtiInlineWrap==='side' && second.hasAttribute('data-dti-inline-separation') &&
   [first,second].every(figure=>figure.querySelector('img').naturalWidth>0)
 })
 const storyImageGeometry=()=>spaced.evaluate(row=>{
  const [side,main]=row.querySelectorAll('figure')
  const first=side.querySelector('img').getBoundingClientRect()
  const second=main.querySelector('img').getBoundingClientRect()
  const text=document.createRange();text.selectNodeContents(row.querySelector('p'))
  const line=text.getBoundingClientRect()
  return {align:side.dataset.dtiInlineLayout,wrap:side.dataset.dtiInlineWrap,
   textBeside:line.right<=first.left && line.top<first.bottom,gap:second.top-first.bottom}
 })
 const desktopSpacing=await storyImageGeometry()
 assert.equal(desktopSpacing.align,'right')
 assert.equal(desktopSpacing.wrap,'side')
 assert.ok(desktopSpacing.textBeside && desktopSpacing.gap>=24,JSON.stringify(desktopSpacing))
 await spaced.evaluate(row=>{row.style.width='360px'})
 await page.waitForFunction(()=>!document.querySelector('#story-image-spacing-fixture figure').dataset.dtiInlineWrap)
 const mobileSpacing=await storyImageGeometry()
 assert.ok(mobileSpacing.gap>=24,JSON.stringify(mobileSpacing))
 await spaced.evaluate(row=>row.remove())
 await page.evaluate(()=>{
  const row=document.createElement('article')
  row.id='agent-reading-layout-fixture';row.className='dsh-tavern-assistant';row.style.width='min(1160px, 100%)'
  row.dataset.dshForkSession='play'
  const photo=(id,align,wrap)=>`<figure id="${id}" class="dsh-tavern-illustration" data-kind="dsh-tavern-image/image" data-dti-plan-align="${align}" data-dti-plan-width="45" data-dti-plan-wrap="${wrap}"><button class="dsh-tavern-image-preview"><img src="/portrait.svg" alt="站台插图"></button><div class="dsh-tavern-image-actions"><button>重画</button><button>改提示词</button><button>改图</button><button>删除图片</button></div></figure>`
  const passage=(id,text)=>`<div class="dsh-tavern-colored-markdown"><div class="markdown"><p>「列车到了吗？」</p><p>「还要等一会。」</p><p id="${id}">${text}</p></div></div>`
  row.innerHTML='<style>[data-dsh-fork-session=play] .dsh-tavern-image-actions {position:absolute;top:10px;right:10px;flex-wrap:nowrap} .dsh-tavern-plugin-media-list {display:flex;flex-direction:column}</style>'+
   '<div class="dsh-tavern-story-body">'+photo('right-portrait','right','side')+passage('next-narration','他走到站台边，望向雨幕中的信号灯。')+
   passage('end-narration','雨声顺着屋檐落在石阶边。他提起行李，望向站台尽头停在灯下的列车。')+'</div>'+
   '<div class="dsh-tavern-plugin-media-list">'+photo('left-end-portrait','left','auto')+photo('right-independent-portrait','right','none')+'</div>'
  document.body.append(row)
 })
 await page.waitForFunction(()=>document.querySelector('#right-independent-portrait').hasAttribute('data-dti-agent-independent'))
 const measureReadingLayout=()=>page.locator('#agent-reading-layout-fixture').evaluate(row=>{
  const rect=id=>row.querySelector('#'+id).querySelector('img').getBoundingClientRect()
  const alongside=(id, image, side)=>{
   const range=document.createRange()
   range.selectNodeContents(row.querySelector('#'+id))
   return [...range.getClientRects()].some(line=>line.top<image.bottom && line.bottom>image.top &&
    (side==='right' ? line.right<=image.left : line.left>=image.right))
  }
  const right=rect('right-portrait'),left=rect('left-end-portrait')
  return {
   rightWraps:alongside('next-narration',right,'right'),
   leftWraps:alongside('end-narration',left,'left'),
   toolbarsAligned:[...row.querySelectorAll('figure')].every(figure=>{
    const image=rect(figure.id),actions=figure.querySelector('.dsh-tavern-image-actions').getBoundingClientRect()
    return Math.abs(actions.left-image.left)<1 && Math.abs(actions.right-image.right)<1 &&
     actions.top>=image.bottom && actions.top-image.bottom<12
   }),
  }
 })
 // Layout passes keep running after the pairing attributes appear (image sizes, paddings), so poll until it settles.
 const expectedReadingLayout={rightWraps:true,leftWraps:true,toolbarsAligned:true}
 let readingLayout=await measureReadingLayout()
 for(let attempt=0;attempt<60&&JSON.stringify(readingLayout)!==JSON.stringify(expectedReadingLayout);attempt++){
  await page.waitForTimeout(100)
  readingLayout=await measureReadingLayout()
 }
 assert.deepEqual(readingLayout,expectedReadingLayout)
 await page.locator('#agent-reading-layout-fixture').evaluate(row=>row.remove())
 const crowded=page.locator('#crowded-agent-turn')
 await page.evaluate(()=>{
  const turn=document.createElement('article')
  turn.id='crowded-agent-turn';turn.className='dsh-tavern-assistant';turn.style.width='min(740px, 100%)'
  const picture=(width,url='/sample.png')=>`<figure class="dsh-tavern-illustration" data-kind="dsh-tavern-image/image" data-dti-plan-align="center" data-dti-plan-width="${width}" data-dti-plan-wrap="none"><button class="dsh-tavern-image-preview"><img src="${url}" alt="测试插图"></button></figure>`
  const prose='<div class="markdown"><p>'+('车站屋顶响着细密的雨声，灯光从斑驳的玻璃斜照进来。'.repeat(5))+'</p></div>'
  turn.innerHTML=picture(82)+'<p>天亮了。</p>'+picture(64)+prose+picture(78,'/portrait.svg')+'<blockquote>「门开了。」</blockquote>'
  document.body.append(turn)
 })
 await page.waitForFunction(()=>{
  const pictures=document.querySelectorAll('#crowded-agent-turn figure')
  return pictures[1]?.dataset.dtiInlineWrap==='side' && pictures[2]?.querySelector('img').naturalHeight===320 &&
    pictures[2].style.getPropertyValue('--dti-inline-width')==='266px'
 })
 const crowdedGeometry=()=>crowded.locator('figure').evaluateAll(figures=>figures.map(figure=>({
  plan:figure.dataset.dtiPlanWidth, align:figure.dataset.dtiInlineLayout, wrap:figure.dataset.dtiInlineWrap||'none',
  width:figure.style.getPropertyValue('--dti-inline-width'),
 })))
 assert.deepEqual(await crowdedGeometry(),[
  {plan:'82',align:'center',wrap:'none',width:'82%'},
  {plan:'64',align:'right',wrap:'side',width:'42%'},
  {plan:'78',align:'left',wrap:'none',width:'266px'},
 ])
 const agentFigure=page.locator('#width-fixture figure')
 const setAgentLayout=(align,width,wrap)=>agentFigure.evaluate((figure,layout)=>{
  Object.assign(figure.dataset,layout)
 },{dtiPlanAlign:align,dtiPlanWidth:String(width),dtiPlanWrap:wrap})
 await setAgentLayout('center',38,'both')
 await page.waitForFunction(()=>document.querySelector('#width-fixture figure').dataset.dtiInlineWrap==='both')
 const agentWrapped=await wrapsBoth()
 assert.ok(agentWrapped.left && agentWrapped.right && agentWrapped.tail.width>700,JSON.stringify(agentWrapped))
 await setAgentLayout('right',42,'side')
 await page.setViewportSize({width:390,height:844})
 await page.waitForFunction(()=>document.querySelector('#width-fixture figure').dataset.dtiInlineLayout==='center')
 await page.waitForFunction(()=>document.querySelector('#agent-auto-wrap-fixture figure').dataset.dtiInlineLayout==='center')
 const phonePortrait = await desktopPicture.evaluate(row => ({
  photo: row.querySelector('img').getBoundingClientRect().width, column: row.getBoundingClientRect().width,
 }))
 assert.ok(phonePortrait.photo >= phonePortrait.column * .53 && phonePortrait.photo <= phonePortrait.column)
 assert.deepEqual(await crowdedGeometry(),[
  {plan:'82',align:'center',wrap:'none',width:'82%'},
  {plan:'64',align:'center',wrap:'none',width:'54%'},
  {plan:'78',align:'center',wrap:'none',width:'54%'},
 ])
 await page.setViewportSize({width:1280,height:1000})
 await page.waitForFunction(()=>document.querySelector('#width-fixture figure').dataset.dtiInlineLayout==='right')
 await page.locator('#agent-standalone-fixture').evaluate(element=>element.remove())
 await page.locator('#agent-auto-wrap-fixture').evaluate(element=>element.remove())
 await page.locator('#agent-stage-fixture').evaluate(element=>element.remove())
 await nearby.evaluate(element=>element.remove())
 await crowded.evaluate(element=>element.remove())
 assert.equal(await page.getByRole('switch',{name:'显示图注'}).isChecked(),false)
 await page.getByRole('switch',{name:'显示图注'}).click()
 await page.locator('#width-fixture figcaption').waitFor({state:'visible'})
 await page.getByRole('switch',{name:'显示图注'}).click()
 await page.locator('#width-fixture figcaption').waitFor({state:'hidden'})
 await page.getByRole('switch',{name:'显示图下操作'}).click()
 await page.getByRole('button',{name:'重画例图'}).waitFor({state:'hidden'})
 await page.waitForFunction(()=>getComputedStyle(document.querySelector('#width-fixture figure')).marginBottom==='4px')
 await displayConfig.selectOption('manual')
 await Promise.all([
  page.waitForResponse(response=>response.url().endsWith('/config') && response.request().method()==='POST'),
  page.getByRole('switch',{name:'文字环绕图片'}).click(),
 ])
 function wrapsBoth(){return page.evaluate(()=>{
  const row=document.querySelector('#width-fixture'),photo=row.querySelector('img').getBoundingClientRect()
  const paragraphs=Array.from(row.querySelectorAll('p'))
  const lines=paragraphs.flatMap(paragraph=>{
   const range=document.createRange();range.selectNodeContents(paragraph)
   return Array.from(range.getClientRects())
  }).filter(rect=>rect.top<photo.bottom && rect.bottom>photo.top)
  const resume=row.querySelector('[data-dti-center-resume]')
  const resumeBox=resume?.getBoundingClientRect()
  const tail=paragraphs.at(-1).getBoundingClientRect()
  return { left: lines.some(rect=>rect.right<=photo.left), right: lines.some(rect=>rect.left>=photo.right),
   photo: photo.toJSON(), resume: resumeBox?.toJSON(), tail: tail.toJSON(),
   resumed: Boolean(resumeBox && resumeBox.width>700 && resumeBox.top<=photo.bottom+38 && tail.width>700 && tail.top>photo.bottom) }
 })}
 await page.waitForFunction(()=>document.querySelector('#width-fixture figure').dataset.dtiInlineWrap==='both')
 const wrapped=await wrapsBoth()
 assert.ok(wrapped.left && wrapped.right && wrapped.resumed,JSON.stringify(wrapped))
 await page.setViewportSize({width:390,height:844})
 await page.waitForFunction(()=>!document.querySelector('#width-fixture figure').dataset.dtiInlineWrap)
 await page.setViewportSize({width:1280,height:1000})
 await page.evaluate(()=>{
  const dialog=document.createElement('dialog')
  dialog.id='display-fixture-dialog'
  document.body.prepend(dialog)
  dialog.append(document.querySelector('#root'))
  const tabRow=document.createElement('div')
  tabRow.setAttribute('data-conversation-tabs','')
  tabRow.innerHTML='<button role="tab" data-tavern-view-tab="chat" aria-selected="false">对话</button><button role="tab" aria-selected="true">画廊</button>'
  const story=document.querySelector('#width-fixture')
  story.remove()
  const chat=tabRow.firstElementChild
  chat.addEventListener('click',()=>{
   chat.setAttribute('aria-selected','true')
   tabRow.lastElementChild.setAttribute('aria-selected','false')
   document.body.append(story)
  })
  document.body.append(tabRow)
  dialog.showModal()
 })
 await page.getByRole('button',{name:'在正文调整',exact:true}).click()
 const liveTools=page.getByRole('group',{name:'正文图片显示编辑'})
 await liveTools.waitFor()
 assert.equal(await page.locator('#display-fixture-dialog').evaluate(dialog=>dialog.open),false)
 assert.equal(await page.getByRole('tab',{name:'对话'}).getAttribute('aria-selected'),'true')
 assert.equal(state.config.imageDisplayLayout,'manual')
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),liveTools.getByRole('button',{name:'靠左'}).click()])
 await page.waitForFunction(()=>getComputedStyle(document.querySelector('#width-fixture figure')).float==='left')
 const resize=page.getByRole('button',{name:'拖动调整图片大小，可用方向键'})
 const before=await inlinePicture.boundingBox()
 const thumb=await resize.boundingBox()
 assert.ok(thumb.x>=before.x&&thumb.x+thumb.width<=before.x+before.width+4)
 await page.mouse.move(thumb.x+thumb.width/2,thumb.y+thumb.height/2)
 await page.mouse.down()
 await page.mouse.move(thumb.x+thumb.width/2+100,thumb.y+thumb.height/2,{steps:7})
 await page.waitForFunction(()=>document.querySelector('#width-fixture img').getBoundingClientRect().width>270)
 await page.mouse.up()
 await page.waitForFunction(()=>document.querySelector('.dti-inline-layout-controls [role=status]')?.textContent==='图片显示默认设置已保存')
 assert.equal(state.config.imageDisplayWidth,Math.round(before.width)+100)
 const displayWidth=liveTools.getByRole('slider',{name:'显示宽度'})
 const track=await displayWidth.boundingBox()
 const beforeDrag=state.config.imageDisplayWidth
 await page.mouse.move(track.x+track.width*.62,track.y+track.height/2)
 await page.mouse.down()
 await page.mouse.move(track.x+track.width*.8,track.y+track.height/2,{steps:7})
 await page.waitForFunction(prior=>document.querySelector('#width-fixture img').getBoundingClientRect().width>prior+30,beforeDrag)
 assert.equal(state.config.imageDisplayWidth,beforeDrag,'拖动时只预览，松手再保存')
 assert.equal((await displayWidth.boundingBox()).y,track.y,'图片缩放时滑杆留在原位')
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),page.mouse.up()])
 const afterDrag=state.config.imageDisplayWidth
 assert.ok(afterDrag>beforeDrag+30)
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),displayWidth.press('ArrowLeft')])
 assert.equal(state.config.imageDisplayWidth,afterDrag-1)
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),liveTools.getByRole('button',{name:'靠右'}).click()])
 await page.waitForFunction(()=>getComputedStyle(document.querySelector('#width-fixture figure')).float==='right')
 const size=liveTools.getByRole('spinbutton',{name:/文字大小/})
 const beforeFont=await page.locator('#width-fixture p').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
 await size.fill('120')
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),size.press('Enter')])
 await page.waitForFunction(before=>parseFloat(getComputedStyle(document.querySelector('#width-fixture p')).fontSize)>before,beforeFont)
 assert.equal(state.config.imageDisplayTextScale,120)
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),liveTools.getByRole('button',{name:'自定'}).click()])
 await page.waitForFunction(()=>document.querySelector('#width-fixture figure').dataset.dtiCustomSide==='right')
 const rightCustom=await wrapsBoth()
 assert.ok(rightCustom.left && !rightCustom.right, '自定位置靠右时，正文实际排在图片左边')
 const position=liveTools.getByRole('slider',{name:'水平位置'})
 const customBox=await position.boundingBox()
 const startX=(await inlinePicture.boundingBox()).x
 await Promise.all([
  page.waitForResponse(response=>response.url().endsWith('/config')),
  page.mouse.click(customBox.x+customBox.width*.26,customBox.y+customBox.height/2),
 ])
 await page.waitForFunction(x=>document.querySelector('#width-fixture img').getBoundingClientRect().x<x-10,startX)
 assert.ok(state.config.imageDisplayOffset>10 && state.config.imageDisplayOffset<40)
 const leftCustom=await wrapsBoth()
 assert.ok(leftCustom.right && !leftCustom.left, '自定位置改到靠左后，正文随图片切换到右边')
 await liveTools.getByRole('button',{name:'完成'}).click()
 await liveTools.waitFor({state:'hidden'})
 assert.equal(await page.locator('#width-fixture figure').getAttribute('data-dti-inline-layout'),'custom')
 await page.evaluate(()=>{
  document.body.prepend(document.querySelector('#root'))
  document.querySelector('#display-fixture-dialog').remove()
 })
 await page.getByRole('switch',{name:'文字环绕图片'}).click()
 await page.waitForFunction(()=>!document.querySelector('#width-fixture figure').dataset.dtiInlineWrap)
 const unwrappedCustom=await wrapsBoth()
 assert.ok(!unwrappedCustom.left && !unwrappedCustom.right, '取消环绕后，正文回到图片下方')
 await page.getByRole('switch',{name:'显示图注'}).click()
 await page.getByRole('switch',{name:'显示图下操作'}).click()
 await page.getByRole('button',{name:'重画例图'}).waitFor()
 await page.getByLabel('生图显示位置').selectOption('floating')
 const placement=page.getByLabel('正文图片查看器',{exact:true});await placement.waitFor()
 const slider=page.getByLabel('悬浮图片宽度',{exact:true})
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),slider.fill('360')])
 await page.waitForFunction(()=>document.querySelector('[data-dti-placement]').getBoundingClientRect().width===360)
 await page.waitForFunction(()=>document.querySelector('[aria-label="悬浮图片宽度"]').value==='360')
 assert.equal(state.config.imageDisplayWidth,360)
 const bounds=await placement.boundingBox(),control=await slider.boundingBox()
 assert.ok(control.y>=bounds.y&&control.y+control.height<=bounds.y+bounds.height)
 await page.setViewportSize({width:390,height:844})
 const mobileBounds=await placement.boundingBox(),mobileControl=await slider.boundingBox()
 assert.ok(mobileControl.y>=mobileBounds.y&&mobileControl.y+mobileControl.height<=mobileBounds.y+mobileBounds.height)
 await page.setViewportSize({width:1280,height:1000})
 await page.getByLabel('生图显示位置').selectOption('inline')
 const promptTab=page.getByRole('button',{name:'提示词',exact:true})
 const presetPicker=page.getByRole('button',{name:'配图预设',exact:true})
 const menu=page.locator('.dti-prompt-menu')
 const choose=async (picker,value)=>{
  await picker.click()
  await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),menu.locator('[data-choice="'+value+'"]').click()])
  await picker.and(page.locator('[data-value="'+value+'"]')).waitFor()
 }
 const selectRule=value=>choose(presetPicker,value)
 const openWorkbench=()=>promptTab.click()
 await promptTab.click()
 assert.equal(await menu.count(),0)
 assert.equal(await page.getByRole('button',{name:'世界书',exact:true}).getAttribute('data-value'),'worldbook:')
 assert.equal(await presetPicker.getAttribute('data-value'),'daily')
 await selectRule('template:')
 assert.equal(state.config.promptSystem,'workbench')
 await openWorkbench()
 const showEditor=async ()=>{
  if(await page.locator('.dti-author-bar').isVisible())return
  await presetPicker.click()
  await menu.locator('.dti-choice-line:has([aria-pressed=true]) .dti-icon-action').click()
 }
 await showEditor()
 await page.getByLabel('提示词模块',{exact:true}).waitFor()
 await page.getByRole('button',{name:'试写台',exact:true}).click()
 const tryout=page.getByRole('region',{name:'提示词试写台',exact:true})
 await tryout.getByRole('button',{name:'更多选项',exact:true}).click()
 const scene=tryout.getByLabel('测试场景',{exact:true})
 await scene.fill('轮廓光照亮雨夜的站台。')
 await tryout.getByText('查找场景词条',{exact:true}).click()
 await tryout.getByRole('button',{name:'插入词条 逆光',exact:true}).waitFor()
 await tryout.getByLabel('词条分组',{exact:true}).selectOption('环境')
 await tryout.getByLabel('搜索场景词条',{exact:true}).fill('站台')
 await tryout.getByRole('button',{name:'插入词条 车站',exact:true}).click()
 assert.match(await scene.inputValue(),/train station, platform, railway tracks/)
 assert.equal(await tryout.getByRole('button',{name:'插入词条 逆光',exact:true}).count(),0)
 await scene.fill('')
 await page.getByRole('button',{name:'试写台',exact:true}).click()
 await page.locator('.dti-author-bar').getByRole('button',{name:'收起编辑'}).click()
 await selectRule('template:sheet.flat')
 assert.equal(state.config.activePromptPreset,'sheet.flat')
 assert.match(await presetPicker.textContent(),/平涂设定/)
 await presetPicker.click()
 assert.match(await menu.locator('[aria-pressed=true]').textContent(),/平涂设定.*sheet/)
 await page.keyboard.press('Escape')
 await selectRule('daily')
 const dailyStyle=page.getByRole('button',{name:'画风',exact:true})
 await choose(dailyStyle,'builtin:galgame-clean')
 assert.equal(state.config.activePreset,'builtin:galgame-clean')
 await page.getByRole('button',{name:'资料库',exact:true}).click()
 await promptTab.click()
 assert.equal(await presetPicker.getAttribute('data-value'),'daily')
 assert.equal(await dailyStyle.getAttribute('data-value'),'builtin:galgame-clean')
 await presetPicker.click()
 assert.equal(await page.getByRole('button',{name:'另存为预设',exact:true}).count(),1)
 await page.keyboard.press('Escape')
 await selectRule('template:')
 await page.getByRole('button',{name:'资料库',exact:true}).click()
 await openWorkbench()
 await showEditor()
 await page.locator('.dti-author-options > summary').click()
 await page.getByLabel('场景模式设置',{exact:true}).locator('summary').first().click()
 await page.getByLabel('启用场景模式',{exact:true}).check()
 await page.getByLabel('场景判断方式',{exact:true}).selectOption('model')
 const style=page.locator('[data-prompt-block="画风"]');await style.locator('summary').first().click()
 await style.getByLabel('NSFW',{exact:true}).check()
 await page.getByRole('button',{name:'保存预设',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('[role="status"]')?.textContent!=='保存中…')
 assert.equal(state.config.promptDefault.structure.scenarios.policy,'model')
 assert.deepEqual(state.config.promptDefault.structure.blocks.find(b=>b.title==='画风').modes,['nsfw'])
 await page.getByRole('button',{name:'资料库',exact:true}).click()
 await openWorkbench()
 await showEditor()
 await page.locator('.dti-author-options > summary').click()
 await page.getByLabel('场景模式设置',{exact:true}).locator('summary').first().click()
 assert.equal(await page.getByLabel('场景判断方式',{exact:true}).inputValue(),'model')
 await page.locator('.dti-author-bar').getByRole('button',{name:'收起编辑'}).click()
 // Entry catalogue adds real records and keeps tag-chain options editable.
 await page.getByRole('button',{name:'资料库',exact:true}).click()
 const library=page.getByLabel('生图词条库',{exact:true});await library.locator('summary').first().click()
 await page.getByRole('button',{name:'添加内置词条',exact:true}).click()
 await page.getByText('已添加 64 条，可继续编辑触发词和内容',{exact:true}).waitFor()
 assert.equal(state.config.promptEntries.length,64)
 await library.getByRole('button',{name:'特写',exact:false}).first().click()
 await page.getByLabel('词条内容写法',{exact:true}).selectOption('tags')
 await page.getByLabel('词条命中后用途',{exact:true}).selectOption('positive')
 await page.getByLabel('视觉资料',{exact:true}).fill('cinematic lighting, rim light, depth of field')
 await page.getByRole('button',{name:'保存词条',exact:true}).click()
 await page.getByText('词条已保存',{exact:true}).waitFor()
 assert.equal(state.config.promptEntries[0].injection,'positive')
 assert.equal(state.config.promptEntries[0].content,'cinematic lighting, rim light, depth of field')
 // Use the real illustration card, script layer and full-screen viewer for #921.
 const clientRoot=new URL('../../tavern-plugin/src/client/',import.meta.url)
 async function declarations(file,names){
  const source=await readFile(new URL(file,clientRoot),'utf8')
  const nodes=parse(source,{ecmaVersion:'latest'}).body
  return names.map(name=>{
   const node=nodes.find(node=>node.type==='FunctionDeclaration'&&node.id?.name===name)
   assert.ok(node,name)
   return source.slice(node.start,node.end)
  }).join('\n')
 }
 const [card,parts,scriptLayer,viewer]=await Promise.all([
  declarations('features/plugin-extensions.js',['TavernIllustrationCard']),
  declarations('ui/message-frame.js',['TavernScriptLayerMedia','TavernScriptLayerPart']),
  declarations('runtime/helper-host.js',['mountTavernScriptLayer']),
  readFile(new URL('image-viewer.js',clientRoot),'utf8')
 ])
 const css=await readFile(new URL('../../tavern-plugin/lib/client-assets/tavern.css',import.meta.url),'utf8')
 await page.addStyleTag({content:css})
 await page.evaluate(()=>document.querySelector('#width-fixture').remove())
 await page.addScriptTag({content:[`(()=>{
  const React=modules.react, h=React.createElement, ReactDOM={...modules['react-dom'],...modules['react-dom/client']}
  const useTavernConfirm=()=>async()=>true,tavernPluginMediaUrl=()=>'/sample.png',openSceneImagePreview=(...args)=>openSceneImage(...args)
  const useOverlay=()=>{},useWindowFullscreen=()=>{},Spinner=()=>null,installTavernTextColors=()=>({dispose(){}}),findTavernQuoteRanges=()=>[],announceTavernMessageRendered=()=>{}
  const TextArea=props=>h('textarea',{'aria-label':props['aria-label'],value:props.value,onChange:event=>props.onChange(event.target.value),autoFocus:props.autoFocus})
  const rpc=async(method,args)=>window.actionCalls.push({method,...args})
  window.actionCalls=[]
 `,viewer,card,parts,scriptLayer,`
  const illustration=h(TavernIllustrationCard,{sessionId:'test',turn:1,item:{id:'picture',kind:'dsh-tavern-image/image',attachment:{},caption:'操作栏验证',prompt:'A room',status:'ready',actions:[{id:'image-edit',label:'改图'}]},illustrator:{revise:async()=>{},redraw:async()=>{},editPrompt:async()=>{},action:async r=>window.actionCalls.push(r)}})
  const failed=h(TavernIllustrationCard,{sessionId:'test',turn:1,item:{id:'failed-picture',kind:'dsh-tavern-image/image',status:'failed',error:'渠道超时'},illustrator:{}})
  function LatePicture() {
   const [ready,setReady]=React.useState(false)
   window.addLatePicture=()=>setReady(true)
   return h('section',{id:'late-picture'},h(TavernScriptLayerPart,{layer:{sessionId:'test',messageId:2},partIndex:0,text:'两段正文'},
    h('p',null,'第一段。'),ready?h(TavernScriptLayerMedia,{id:'late'},h('span',null,'后台插图')):null,h('p',null,'第二段。')))
  }
  ReactDOM.createRoot(document.querySelector('#host')).render(h(React.Fragment,null,h(TavernScriptLayerPart,{layer:{sessionId:'test',messageId:1},partIndex:0,text:'正文'},h('p',null,'正文'),h(TavernScriptLayerMedia,{id:'picture'},illustration)),h('section',{id:'failed-picture'},failed),h(LatePicture)))
 })()`].join('\n')})
 const toolbar=page.locator('#host .dsh-tavern-image-actions').filter({has:page.getByRole('button',{name:'删除图片',exact:true})});await toolbar.waitFor()
 assert.equal(await toolbar.count(),1)
 const boxes=await toolbar.locator('button').evaluateAll(buttons=>buttons.map(b=>({top:b.getBoundingClientRect().top,text:b.textContent})))
 assert.equal(new Set(boxes.map(b=>b.top)).size,1,JSON.stringify(boxes))
 await toolbar.getByRole('button',{name:'改提示词',exact:true}).click()
 const prompt=page.getByRole('textbox',{name:'画面提示词'})
 await prompt.fill('接管前编辑')
 await page.evaluate(()=>document.querySelector('[data-dsh-script-layer]').setAttribute('data-card-touched',''))
 await page.locator('[data-dsh-script-layer] figure').waitFor()
 const lateLayer=page.locator('#late-picture [data-dsh-script-layer]')
 await lateLayer.evaluate(layer=>layer.setAttribute('data-card-touched',''))
 await lateLayer.waitFor()
 await page.evaluate(()=>window.addLatePicture())
 await lateLayer.getByText('后台插图').waitFor()
 assert.deepEqual(await lateLayer.locator(':scope > *').allTextContents(),['第一段。','后台插图','第二段。'])
 assert.equal(await prompt.inputValue(),'接管前编辑','保留插图表单的 React 状态')
 await page.getByRole('button',{name:'取消',exact:true}).click()
 await page.evaluate(()=>{document.querySelector('[data-dsh-script-layer]').innerHTML='<p>脚本改写的正文</p>'})
 await page.getByRole('button',{name:'放大插图'}).click()
 const inlineViewer=page.getByRole('dialog',{name:'场景插画'})
 await inlineViewer.getByRole('button',{name:'改提示词重画'}).click()
 await prompt.waitFor()
 await page.getByRole('button',{name:'取消',exact:true}).click()
 await toolbar.getByRole('button',{name:'改图',exact:true}).click()
 await page.waitForFunction(()=>window.actionCalls.some(call=>call.actionId==='image-edit'))
 await toolbar.getByRole('button',{name:'删除图片',exact:true}).click()
 await page.waitForFunction(()=>window.actionCalls.some(call=>call.method==='removePluginMediaVersion'))
 await page.locator('#failed-picture').getByRole('button',{name:'移除',exact:true}).click()
 await page.waitForFunction(()=>window.actionCalls.some(call=>call.method==='removePluginMediaVersion' && call.itemId==='failed-picture' && call.version===null))
 await page.getByRole('button',{name:'设置',exact:true}).click()
 const placementSelect=page.getByLabel('生图显示位置')
 if(!await placementSelect.isVisible())await page.locator('summary').filter({hasText:'图片显示'}).click()
 await placementSelect.selectOption('floating')
 const floatingPreview=placement.getByRole('button').filter({has:page.getByRole('img',{name:'操作栏验证'})})
 await floatingPreview.click()
 const floatingViewer=page.getByRole('dialog',{name:'正文插图'})
 await floatingViewer.getByRole('button',{name:'改图',exact:true}).click()
 await page.waitForFunction(()=>window.actionCalls.filter(call=>call.actionId==='image-edit').length===2)
 await floatingPreview.click()
 await floatingViewer.getByRole('button',{name:'重画',exact:true}).click()
 await page.getByRole('region',{name:'重画插图'}).waitFor()
 await page.getByRole('button',{name:'取消',exact:true}).click()
 await placementSelect.selectOption('inline')
 await page.locator('#host').screenshot({path:process.env.DSH_TOOLBAR_SCREENSHOT||join(tmpdir(),'dsh-image-actions-row.png')})
 await page.setViewportSize({width:390,height:844})
 await page.evaluate(()=>document.querySelector('#host').style.width='350px')
 const narrow=await toolbar.locator('button').evaluateAll(buttons=>buttons.map(b=>b.getBoundingClientRect().top))
 assert.equal(new Set(narrow).size,1)
 await channel.waitFor()
 assert.equal(await channel.locator('option[value="workflow/disabled-comfy"]').count(),0)
 await Promise.all([page.waitForResponse(response=>response.url().endsWith('/config')),channel.selectOption('workflow/story-comfy')])
 assert.equal(state.config.imageBackend,'comfyui')
 assert.equal(state.config.defaultWorkflow,'story-comfy')
 assert.equal(state.config.storyImageTargetOverride,true)
 assert.deepEqual(errors,[])
 console.log('PASS: scenario and placement settings, inline illustration actions after script takeover, floating edit/redraw, desktop and mobile action bar')
}finally{await browser.close()}
