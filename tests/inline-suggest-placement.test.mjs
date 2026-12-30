import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {browserReactScript,inlineFieldScript} from './fixtures/browser-react.mjs'
// The 触发词 / 标签 suggestion list sits against its input: under it, or above it when the window has no room below,
// and stays there when the list shrinks while typing (it used to keep the placement measured for the long list).
test('chip suggestions stay against the input after the list shrinks while typing',async()=>{
  const {chromium}=await import('playwright')
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{
    for(const viewport of [{width:1100,height:700},{width:375,height:640}]){
      const page=await browser.newPage({viewport}),errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.setContent('<html><body style="margin:0"><div id="root"></div></body></html>')
      await page.addStyleTag({content:await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css',import.meta.url),'utf8')})
      const inline=await inlineFieldScript()
      await page.addScriptTag({content:await browserReactScript()+';window.React=modules.react;window.ReactDOM={...modules["react-dom"],...modules["react-dom/client"]};'+inline+';window.InlineField=InlineField;window.InlineGrid=InlineGrid;'})
      await page.evaluate(()=>{
        const names=Array.from({length:40},(_,i)=>'条目'+i).concat(['总部大堂'])
        const App=()=>{const [v,setV]=React.useState([]);return React.createElement('div',{className:'ap-ui',style:{height:'100vh',overflow:'clip'}},React.createElement('div',{style:{height:'calc(100vh - 110px)'}}),React.createElement(InlineGrid,{label:'设置',columns:1},React.createElement(InlineField,{kind:'chips',label:'触发词',value:v,suggest:names,onCommit:setV})),React.createElement('div',{style:{height:'60px'}}))}
        ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App))
      })
      const input=page.getByRole('combobox')
      await input.scrollIntoViewIfNeeded();await input.focus()
      // Wait for the filtered items AND their ResizeObserver placement. A
      // fixed timeout can read the short list at the old, full-height offset.
      const placed = count => page.waitForFunction(expected => {
        const list = document.querySelector('.fork-chip-suggest')
        if (!list || list.querySelectorAll('[role=option]').length !== expected) return false
        const i = document.querySelector('[role=combobox]').getBoundingClientRect(), p = list.getBoundingClientRect()
        return p.height > 0 && Math.min(Math.abs(p.top-i.bottom),Math.abs(i.top-p.bottom)) <= 12
      }, count, {timeout:3000})
      await placed(30)
      await input.fill('总部')
      await placed(2) // 总部大堂 + create 总部
      assert.deepEqual(errors,[]);await page.close()
    }
  }finally{await browser.close()}
})
