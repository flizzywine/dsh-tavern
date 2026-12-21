import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { png } from './fixtures/asset-packs/pack.mjs'

test('the outfit dialog revokes replaced, removed and closed sheet previews only', {timeout: 30000}, async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<main></main>')
  const built = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/lib/client/stage-asset-pack-ui.mjs', import.meta.url), 'utf8')
  await page.addScriptTag({content: await browserReactScript() + `
    window.createStageAssetPackViews = (()=>{${built.replace(/\bexport\s*\{createStageAssetPackViews\};\s*$/, 'return createStageAssetPackViews;')}})()
  `})
  await page.evaluate(() => {
    const React = modules.react, h = React.createElement
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const revoked = [], revoke = URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL = url => { revoked.push(url); revoke(url) }
    const core = new Proxy({
      React, h, directorCommands:{dimensionGroups:[]},
      Modal: ({head,foot,children}) => h('section',null,head,children,foot),
      Button: ({children,disabled,onClick}) => h('button',{disabled,onClick},children),
      IconButton: ({label,disabled,onClick}) => h('button',{'aria-label':label,disabled,onClick}),
      figureOutfitView: (_,outfit) => outfit,
      figureEditorEmotions: () => [],
      useFigureLook: () => ({upper:()=>'',face:''}),
    }, {get:(target,key)=>target[key] ?? (()=>null)})
    const { GenDialog } = createStageAssetPackViews(core)
    const pack = {manifest:{id:'p'},figures:{hero:{id:'hero',name:'Hero',outfits:[{key:'day'}]}}}
    const gen = {dialog:{mode:'outfit',target:{figureId:'hero',outfitKey:'day'}},
      listStyles:async()=>({options:[],current:{id:'no-style'}}),errors:{},pending:{},closeDialog:()=>root.render(null)}
    window.revoked = revoked
    window.shared = URL.createObjectURL(new Blob(['unrelated']))
    window.openDialog = () => root.render(h(React.StrictMode,null,h(GenDialog,{gen,pack})))
    window.openDialog()
  })
  const input = page.getByLabel('上传服装设定图')
  const preview = page.locator('.ap-gd-sheet-slot img')
  async function upload(name,color,previous) {
    await input.setInputFiles({name,mimeType:'image/png',buffer:png(color)})
    await page.waitForFunction(old => {
      const image = document.querySelector('.ap-gd-sheet-slot img')
      return image?.src !== old && image?.naturalWidth > 0
    },previous)
    return preview.getAttribute('src')
  }
  const first = await upload('first.png',[6,20,60])
  const second = await upload('second.png',[60,20,6],first)
  await page.getByRole('button',{name:'移除服装设定图'}).click()
  await preview.waitFor({state:'detached'})
  const third = await upload('third.png',[20,60,6])
  await page.getByRole('button',{name:'关闭',exact:true}).click()
  await page.waitForFunction(() => document.querySelector('main').childElementCount === 0)
  assert.deepEqual(await page.evaluate(async () => ({revoked:[...window.revoked],shared:await (await fetch(window.shared)).text()})),
    {revoked:[first,second,third],shared:'unrelated'})
})
