// Manual browser fixture: node tests/browser/frame-touch-browser-smoke.mjs
// Uses synthetic TouchEvents to verify real DOM/layout and postMessage routing.
// Physical-device native gesture behavior still requires Android acceptance.
import http from 'node:http'
import { readFile } from 'node:fs/promises'
const client = await readFile(new URL('../../tavern-plugin/lib/client.js', import.meta.url))
const page = `<!doctype html><meta charset="utf-8"><title>Issue 44 touch relay regression</title>
<style>#conversation{height:400px;overflow:auto;scroll-behavior:smooth}iframe{height:320px;width:95%;border:1px solid}#spacer{height:2000px}</style>
<h1>Issue 44 — browser layout regression</h1><button id="run">运行滚动接力测试</button><pre id="result">等待测试</pre><div id="conversation"><div id="mount"></div><div id="mount2"></div><div id="spacer"></div></div>
<script>window.__ModuleLoader__={load(value){window.client=value.factory(()=>({}))}};</script><script src="/client.js"></script>
<script>
const trace=[];addEventListener('message',e=>{if(e.data?.type?.includes('frame-touch')||e.data?.type==='dsh-tavern-frame-scroll')trace.push(e.data)});
const content='<div id="inner" style="height:100px;overflow-y:auto;touch-action:none;scroll-behavior:smooth"><div style="height:200px">测试正文：内层先滚动，剩余交给外层</div></div>';
const life=client.createTavernMessageFrameLifecycle({content,eager:true,runtimeReporting:false},{window});
const release=life.start(()=>{}), doc=life.snapshot().visibleDocument, frame=document.createElement('iframe');
frame.srcdoc=doc.html;document.querySelector('#mount').append(frame);doc.ref(frame);
// 卡片常见写法：正文里用 <style> 锁住 body 的手势。touch-action 沿祖先求交，body 上的
// none 会让浏览器不把整笔手势认作滚动 —— 帧内没有滚动范围（帧高=内容高），也不会链
// 给会话容器，于是哪儿都不动（真机报告：59 次 touchmove、0 次 preventDefault、两边都 0）。
const blocked='<style>body{touch-action:none}</style><div id="plain">正文段落：这一帧没有可滚区域，拖动应当交给外层会话区。</div>';
const blockedLife=client.createTavernMessageFrameLifecycle({content:blocked,eager:true,runtimeReporting:false},{window});
const blockedRelease=blockedLife.start(()=>{}), blockedDoc=blockedLife.snapshot().visibleDocument, blockedFrame=document.createElement('iframe');
blockedFrame.srcdoc=blockedDoc.html;document.querySelector('#mount2').append(blockedFrame);blockedDoc.ref(blockedFrame);
const pause=()=>new Promise(resolve=>setTimeout(resolve,30));
document.querySelector('#run').onclick=async()=>{
 const out=document.querySelector('#result'),outer=document.querySelector('#conversation'),w=frame.contentWindow,inner=w.document.querySelector('#inner');
 try {
 const gesture=(type,y)=>{const point=new w.Touch({identifier:1,target:inner,screenX:100,screenY:y,clientX:100,clientY:y});inner.dispatchEvent(new w.TouchEvent(type,{bubbles:true,cancelable:true,touches:type==='touchend'?[]:[point],changedTouches:[point]}))};
 outer.scrollTo({top:0,behavior:'instant'});inner.scrollTo({top:90,behavior:'instant'});
 gesture('touchstart',200);gesture('touchmove',100);await pause();
 if(inner.scrollTop!==100||outer.scrollTop!==90)throw Error('partial consumption: '+inner.scrollTop+'/'+outer.scrollTop);
 gesture('touchcancel',100);
 inner.style.touchAction='pan-y';outer.scrollTo({top:0,behavior:'instant'});
 gesture('touchstart',200);gesture('touchmove',150);gesture('touchmove',100);gesture('touchend',100);await pause();
 if(outer.scrollTop!==0)throw Error('native pan received synthetic scroll');
 inner.style.touchAction='none';gesture('touchstart',200);gesture('touchmove',160);await pause();gesture('touchstart',160);gesture('touchmove',140);await pause();gesture('touchmove',120);await pause();
 if(outer.scrollTop!==80)throw Error('fresh gesture cancelled by stale stop: '+outer.scrollTop);
 gesture('touchcancel',120);
 // 根元素归一化：卡片把 body 锁成 none 之后，本模块必须把它改回 auto，否则原生滚动
 // 链整条失效（这是「正文划不动」的真机根因，见 PR 说明）。
 await pause();
 const blockedBody=blockedFrame.contentWindow.document.body;
 const blockedAction=blockedFrame.contentWindow.getComputedStyle(blockedBody).touchAction;
 if(blockedAction!=='auto')throw Error('root touch-action not restored: '+blockedAction);
 blockedRelease();release();
 out.textContent='PASS: inner 10px + outer 90px; smooth CSS bypassed; native pan untouched; new gesture survives old cancellation; body touch-action restored to '+blockedAction+'; lifecycle disposed';
 }catch(error){out.textContent='FAIL: '+error.stack+' '+JSON.stringify(trace)}
};
</script>`
const server = http.createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/client.js'?'application/javascript':'text/html; charset=utf-8');res.end(req.url==='/client.js'?client:page)})
server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port))
