// Production projection + registered assistant renderer + installed DSH MarkdownText.
// No model, live chat, or card data. Run with esbuild on PATH and DSH_BROWSER_ROOT
// pointing to an installed DSH package (the directory containing node_modules).
import { createServer } from 'node:http'
import { readFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { projectReplyLayers } from '../../tavern-plugin/lib/domain/reply-presentation.js'

if (!process.env.DSH_BROWSER_ROOT) throw Error('Set DSH_BROWSER_ROOT to the installed DSH package')
const require = createRequire(path.join(process.env.DSH_BROWSER_ROOT, 'node_modules/@deepseek-ai/dsh-client-ui-primitives/package.json'))
const domRequire = createRequire(require.resolve('react-dom/client'))
const source = await readFile(new URL('../../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
const css = await readFile(new URL('../../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
const prose = '# 原生正文\n\n' + Array.from({ length: 35 }, (_, i) => `第 ${i + 1} 段：风吹过窗边，**她回过头**。这是一段用于检查正文中央滑动的文字。`).join('\n\n')
const panel = '<style>body{font:16px sans-serif}button{min-height:44px}</style><button id="status" onclick="this.textContent=\'状态已打开\'">查看状态</button><details><summary>展开说明</summary>卡片交互仍然有效</details>'
const cases = {
  plain: prose,
  mixed: prose + '\n\n' + panel + '\n\n尾声仍在原生页面。',
  full: '<!doctype html><html><body>' + panel + '<p>整页 HTML 仍隔离。</p></body></html>',
  code: '这是代码示例：`<button>不会执行</button>`\n\n```js\nconst html = "<script>window.unwanted=true</script>"\n```',
  streaming: prose
}
const buildDir = await mkdtemp(path.join(tmpdir(), 'dsh-native-prose-build-'))
let primitivesEntry = require.resolve('@deepseek-ai/dsh-client-ui-primitives')
let primitivesClientEntry = null
try {
  const rootSource = await readFile(primitivesEntry, 'utf8')
  if (!rootSource.includes('MarkdownText')) {
    primitivesClientEntry = require.resolve('@deepseek-ai/dsh-client-ui-primitives/client')
  }
} catch {}
let storeEntry = null
if (primitivesClientEntry) {
  try { storeEntry = require.resolve('@deepseek-ai/dsh-client-store') } catch {}
}
const esbuildInput = primitivesClientEntry
  ? `import * as React from ${JSON.stringify(domRequire.resolve('react'))};
import * as ReactJSXRuntime from ${JSON.stringify(domRequire.resolve('react/jsx-runtime'))};
import * as ReactDOM from ${JSON.stringify(require.resolve('react-dom'))};
import {createRoot} from ${JSON.stringify(require.resolve('react-dom/client'))};
${storeEntry ? `import * as clientStore from ${JSON.stringify(storeEntry)};` : 'const clientStore={};'}
window.fixture={React,createRoot};
const mods=new Map(),cache=new Map();
function materialize(ownerId,key){
  if(cache.has(key))return cache.get(key);
  const entry=mods.get(key);
  if(!entry)return{};
  const req=name=>{
    if(name==='react')return React;
    if(name==='react/jsx-runtime')return ReactJSXRuntime;
    if(name==='react-dom')return ReactDOM;
    if(name==='react-dom/client')return{createRoot};
    if(name==='@deepseek-ai/dsh-client-store')return clientStore;
    if(name.startsWith('./'))return materialize(ownerId,ownerId+'/'+name.slice(2));
    if(mods.has(name))return materialize(name,name);
    return{};
  };
  req.async=async spec=>req(spec);
  const exp=entry.factory(req);
  cache.set(key,exp);
  return exp;
}
window.__ModuleLoader__={load(d){
  const key=d.chunk?d.id+'/'+d.chunk:d.id;
  mods.set(key,d);
  if(d.meta&&typeof document!=='undefined'){
    for(const sheet of Object.values(d.meta()?.stylesheets||{})){
      const style=document.createElement('style');
      style.textContent=sheet.text({asset:p=>'/'+p});
      document.head.appendChild(style);
    }
  }
  if(!d.chunk&&d.id!=='@deepseek-ai/dsh-client-ui-primitives')window.client=materialize(d.id,d.id);
}};`
  : `import * as React from ${JSON.stringify(domRequire.resolve('react'))};
import {createRoot} from ${JSON.stringify(require.resolve('react-dom/client'))};
import * as primitives from ${JSON.stringify(primitivesEntry)};
window.fixture={React,createRoot};
window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?React:name==='@deepseek-ai/dsh-client-ui-primitives'?primitives:{});}};`
execFileSync('esbuild', ['--bundle', '--format=iife', '--outfile=' + path.join(buildDir, 'deps.js'),
  '--alias:react=' + path.dirname(domRequire.resolve('react')), '--define:process.env.NODE_ENV="production"',
  '--alias:react-dom=' + path.dirname(require.resolve('react-dom/package.json')),
  '--loader:.woff=dataurl', '--loader:.woff2=dataurl', '--loader:.ttf=dataurl', '--log-level=warning'], {
  input: esbuildInput,
  encoding: 'utf8', maxBuffer: 20 * 1024 * 1024
})
const depsBundle = await readFile(path.join(buildDir, 'deps.js'), 'utf8')
const bundle = primitivesClientEntry ? depsBundle + '\n' + await readFile(primitivesClientEntry, 'utf8') : depsBundle
const primitiveCss = primitivesClientEntry ? '' : await readFile(path.join(buildDir, 'deps.css'))
const runner = `const {React,createRoot}=window.fixture;
const slots={};client.createTavernAssistantRendererFeatureModule().register({
ctx:{effect(run,label){return label==='dsh-tavern: game script owner'?()=>{}:run();}},
slots:{inject:(_name,run)=>run(),register(spec,view){slots[spec.key]=view;return()=>{};}}});
const mode=new URL(location.href).searchParams.get('mode')||'mixed';
const cases=${JSON.stringify(cases)};
const props={sessionId:mode,node:{data:{status:mode==='streaming'?'running':'completed',blocks:[{kind:'text',text:cases[mode]}],finalNode:{seq:1}},location:{kind:'turn',turn:{turn:1,status:'closed'}}},useTurnData:()=>null,fileMentions:()=>undefined};
createRoot(document.querySelector('#app')).render(React.createElement(slots['assistant-step'],props));`

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/deps.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(bundle)
  if (url.pathname === '/deps.css') return res.writeHead(200, { 'Content-Type': 'text/css' }).end(primitiveCss)
  if (url.pathname === '/client.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(source)
  if (url.pathname === '/runner.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(runner)
  if (url.pathname.startsWith('/api/')) {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')
    const mode = (body ? JSON.parse(body).sessionId : url.searchParams.get('sessionId')) || 'mixed'
    const layers = projectReplyLayers(cases[mode] || cases.mixed)
    return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, view: {
      mode: 'story', card: { name: '渲染测试卡' }, tavernRuntimePolicy: { trustedCardMode: false },
      replyProjections: [{ version: 2, turn: 1, mode: layers.displayMode, text: layers.displayText, parts: layers.displayParts }]
    } }))
  }
  if (url.pathname.endsWith('.css')) return res.writeHead(200, { 'Content-Type': 'text/css' }).end('')
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>普通正文原生渲染验证</title>
<link rel="stylesheet" href="/deps.css"><style>${css}body{margin:0;font:16px/1.8 system-ui;color:#ddd;background:#17191d}#scroller{height:100dvh;overflow-y:auto;touch-action:pan-y;padding:16px;box-sizing:border-box}#app{max-width:760px;margin:auto}p{margin:18px 0}h1{font-size:24px}pre{white-space:pre-wrap}iframe{width:100%;border:0}</style>
<main id="scroller"><div id="app"></div></main><script src="/deps.js"></script><script src="/client.js"></script><script src="/runner.js"></script>`)
})
server.listen(0, '127.0.0.1', () => console.log('NATIVE_PROSE_SMOKE_URL=http://127.0.0.1:' + server.address().port))
