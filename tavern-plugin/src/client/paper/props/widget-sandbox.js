// 纸上剧场自定义物理互动小组件受限 iframe 沙盒挂载器。
// 遵循 sandbox="allow-scripts"（无 allow-same-origin），纹理经宿主转为 data URL 后通过 postMessage 注入。
import { createFrames } from './original/frames.js'
import { createEl, isReducedMotion } from './surface.js'

const SANDBOX_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;"
const textureDataCache = new Map()
const MAX_TEXTURE_CACHE = 48

function randomToken() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return 'pw-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36)
}

function escapeJsonForScript(obj) {
  return JSON.stringify(obj).replace(/<\//g, '<\\/')
}

function buildInjectedHtml(rawHtml, token, demoMode) {
  const source = String(rawHtml || '')
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">`
  if (demoMode) {
    if (/<head[\s>]/i.test(source)) {
      return source.replace(/<head([^>]*)>/i, `<head$1>${cspTag}`)
    }
    return `<!doctype html><html><head><meta charset="utf-8">${cspTag}</head><body>${source}</body></html>`
  }

  const headInject = `${cspTag}`
    + `<script>window.__PAPER_HOST_BRIDGE__=true;window.__PAPER_WIDGET_TOKEN__=${escapeJsonForScript(token)};</script>`
    + `<style id="pt-host-bridge-style">html,body{margin:0;padding:0;background:transparent;overflow:hidden;width:100%;height:auto;}</style>`

  const bridgeScript = `<script id="pt-host-bridge-script">(function(){
var token=window.__PAPER_WIDGET_TOKEN__;
var instance=null;
var hostRoot=null;
var ro=null;
var lastHeight=0;
function post(type,extra){
  try{parent.postMessage(Object.assign({type:type,token:token},extra||{}),'*');}catch(e){}
}
function measure(){
  var el=hostRoot||document.body;
  if(!el)return;
  var h=Math.ceil(Math.max(el.scrollHeight||0,el.getBoundingClientRect().height||0));
  if(h>0&&Math.abs(h-lastHeight)>=2){lastHeight=h;post('paper-widget:resize',{height:h});}
}
function ensureRoot(){
  if(hostRoot)return hostRoot;
  document.body.innerHTML='';
  hostRoot=document.createElement('div');
  hostRoot.id='pt-host-root';
  hostRoot.style.width='100%';
  hostRoot.style.overflow='hidden';
  document.body.appendChild(hostRoot);
  if(typeof ResizeObserver==='function'){
    ro=new ResizeObserver(function(){measure();});
    ro.observe(hostRoot);
  }
  return hostRoot;
}
// iframe 与宿主不同源。只传一条待执行帧请求，回调和输入留在沙盒内。
var callbacks=new Map(),listeners=new Set(),seq=0,pending=0,visible=false;
var input=false;
function prioritize(){input=true;}
window.addEventListener('pointerdown',prioritize,true);
window.addEventListener('pointermove',prioritize,true);
function schedule(){
  if(visible&&callbacks.size&&!pending){
    pending=++seq;
    post('paper-widget:request',{id:pending,input:input});input=false;
  }
}
var frames={
  get visible(){return visible;},
  onVisibility:function(fn){listeners.add(fn);return function(){listeners.delete(fn);};},
  requestAnimationFrame:function(fn){var id=++seq;callbacks.set(id,fn);schedule();return id;},
  cancelAnimationFrame:function(id){
    callbacks.delete(id);
    if(!callbacks.size&&pending){pending=0;post('paper-widget:cancel');}
  }
};
function makeProps(payload){
  var p=Object.assign({},payload||{});
  p.frames=frames;
  p.onStateChange=function(nextState){post('paper-widget:state',{state:nextState});};
  return p;
}
window.addEventListener('message',function(ev){
  var d=ev.data;
  if(!d||typeof d!=='object'||d.token!==token)return;
  if(d.type==='paper-widget:visibility'){
    visible=d.visible;
    listeners.forEach(function(fn){fn(visible);});
    schedule();
  }else if(d.type==='paper-widget:frame'){
    if(!pending||pending!==d.id)return;
    pending=0;
    if(visible)Array.from(callbacks).forEach(function(pair){
      if(callbacks.delete(pair[0]))pair[1](d.time-performance.timeOrigin);
    });
    schedule();
  }else if(d.type==='paper-widget:init'||d.type==='paper-widget:update'){
    visible=d.visible;
    frames.maxPixels=d.maxPixels;
    var props=makeProps(d.props);
    var fn=window.mountComponent;
    if(typeof fn!=='function'){
      var r=ensureRoot();
      r.textContent='该小组件未导出 window.mountComponent';
      r.style.cssText='padding:12px;font:14px/1.6 system-ui,sans-serif;color:#a43b2e;';
      measure();
      return;
    }
    if(!instance){
      try{
        instance=fn(ensureRoot(),props);
      }catch(err){
        post('paper-widget:error',{message:String(err&&err.message||err)});
      }
    }else if(typeof instance.update==='function'){
      try{instance.update(props);}catch(err){post('paper-widget:error',{message:String(err&&err.message||err)});}
    }
    setTimeout(measure,20);
    setTimeout(measure,160);
  }else if(d.type==='paper-widget:dispose'){
    try{ro&&ro.disconnect();}catch(e){}
    try{instance&&typeof instance.dispose==='function'&&instance.dispose();}catch(e){}
    callbacks.clear();listeners.clear();pending=0;instance=null;
  }
});
function notifyReady(){post('paper-widget:ready',{});}
if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',notifyReady);}else{notifyReady();}
})();<\\/script>`.replace('<\\/script>', '</script>')

  let out = source
  if (/<head[\s>]/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, `<head$1>${headInject}`)
  } else if (/<html[\s>]/i.test(out)) {
    out = out.replace(/<html([^>]*)>/i, `<html$1><head><meta charset="utf-8">${headInject}</head>`)
  } else {
    out = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">${headInject}</head><body>${out}</body></html>`
  }
  if (/<\/body\s*>/i.test(out)) {
    out = out.replace(/<\/body\s*>/i, `${bridgeScript}</body>`)
  } else {
    out += bridgeScript
  }
  return out
}

async function fetchTextureAsDataUrl(url) {
  if (!url || typeof url !== 'string') return null
  if (url.startsWith('data:')) return url
  if (textureDataCache.has(url)) return textureDataCache.get(url)
  try {
    const res = await fetch(url, { credentials: 'same-origin' })
    if (!res.ok) return null
    const blob = await res.blob()
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('read failed'))
      reader.readAsDataURL(blob)
    })
    if (textureDataCache.size >= MAX_TEXTURE_CACHE) {
      const firstKey = textureDataCache.keys().next().value
      textureDataCache.delete(firstKey)
    }
    textureDataCache.set(url, dataUrl)
    return dataUrl
  } catch {
    return null
  }
}

async function resolveTextures(sourceMap) {
  if (!sourceMap || typeof sourceMap !== 'object') return {}
  const entries = Object.entries(sourceMap)
  const out = {}
  await Promise.all(entries.map(async ([key, val]) => {
    if (!val) { out[key] = null; return }
    const dataUrl = await fetchTextureAsDataUrl(val)
    if (dataUrl) out[key] = dataUrl
  }))
  return out
}

function parseSavedState(raw) {
  if (!raw) return {}
  if (typeof raw === 'object') return raw
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function mountWidgetSandbox(container, initial) {
  let opts = { ...initial }
  let disposed = false
  let iframe = null
  let iframeReady = false
  let frames, frameId, generation = 0

  function send(type, data) {
    if (iframeReady) iframe?.contentWindow?.postMessage({ type, token: currentToken, ...data }, '*')
  }
  let currentToken = ''
  let currentHtmlSignature = ''
  let resolvedTextures = {}
  let root = null
  let statusNode = null

  function buildWidgetProps() {
    const { block, dark = false, readingMode = 'book', reducedMotion, progress } = opts
    const item = block?.item || {}
    const props = block?.props || {}
    const labels = {
      ...(item.labels || {}),
      ...(props.header ? { header: props.header } : {}),
      ...(props.stamp ? { stamp: props.stamp } : {}),
      ...(props.seal ? { seal: props.seal } : (props.tape ? { seal: props.tape, tape: props.tape } : {})),
      ...(props.sub ? { subtitle: props.sub, sub: props.sub } : {}),
      ...(props.subtitle ? { subtitle: props.subtitle } : {})
    }
    return {
      fields: Array.isArray(block?.fields) ? [...block.fields] : [],
      skin: {
        preset: props.skin || item.skin || item.skinPresets?.[0]?.key || '',
        emblem: props.emblem || item.emblem || 'none',
        labels
      },
      textures: resolvedTextures,
      state: parseSavedState(progress?.get?.()),
      mode: readingMode || 'book',
      dark: Boolean(dark),
      reducedMotion: typeof reducedMotion === 'boolean' ? reducedMotion : isReducedMotion(),
      plain: false
    }
  }

  function postProps(type = 'paper-widget:update') {
    if (!iframe || !iframeReady || !iframe.contentWindow || opts.demoMode) return
    try {
      iframe.contentWindow.postMessage({
        type,
        token: currentToken,
        visible: frames.visible,
        maxPixels: frames.maxPixels,
        props: buildWidgetProps()
      }, '*')
    } catch {}
  }

  function onMessage(ev) {
    if (disposed || !iframe || ev.source !== iframe.contentWindow) return
    const data = ev.data
    if (!data || typeof data !== 'object' || data.token !== currentToken) return
    if (data.type === 'paper-widget:ready') {
      iframeReady = true
      if (statusNode) { statusNode.remove(); statusNode = null }
      postProps('paper-widget:init')
    } else if (data.type === 'paper-widget:request' && frames && Number.isSafeInteger(data.id)) {
      frames.cancelAnimationFrame(frameId)
      if (data.input) frames.prioritize()
      frameId = frames.requestAnimationFrame(time => {
        send('paper-widget:frame', { id: data.id, time: performance.timeOrigin + time })
      })
    } else if (data.type === 'paper-widget:cancel') {
      frames?.cancelAnimationFrame(frameId)
    } else if (data.type === 'paper-widget:resize') {
      const h = Math.max(120, Math.min(1800, Math.ceil(Number(data.height) || 260)))
      iframe.style.height = h + 'px'
    } else if (data.type === 'paper-widget:state') {
      try {
        const serialized = JSON.stringify(data.state ?? {})
        opts.progress?.set?.(serialized)
        opts.onDebugState?.(data.state)
      } catch {}
    } else if (data.type === 'paper-widget:error') {
      if (statusNode) statusNode.textContent = '小组件运行异常：' + String(data.message || '')
    }
  }

  function destroyFrame() {
    if (iframe?.contentWindow && !opts.demoMode) {
      try { iframe.contentWindow.postMessage({ type: 'paper-widget:dispose', token: currentToken }, '*') } catch {}
    }
    frames?.dispose()
    frames = null
    iframe?.remove()
    iframe = null
    iframeReady = false
  }

  function renderPlain() {
    destroyFrame()
    const nextRoot = createEl('div', { className: 'pt-plain', text: opts.block?.fallback || '' })
    if (root && root.parentNode === container) container.replaceChild(nextRoot, root)
    else { container.textContent = ''; container.append(nextRoot) }
    root = nextRoot
  }

  async function ensureLoadedAndMount(forceReload = false) {
    if (disposed) return
    const version = ++generation
    if (opts.plain) { renderPlain(); return }

    const item = opts.block?.item || {}
    const htmlSig = opts.inlineHtml !== undefined
      ? `inline:${opts.inlineHtml.length}:${opts.demoMode ? 'demo' : 'host'}`
      : `${item.widgetId || ''}@${item.widgetVersion || 0}:${opts.demoMode ? 'demo' : 'host'}`

    if (!root || root.classList.contains('pt-plain')) {
      const cls = 'pt-unit pt-widget pt-block' + (opts.demoMode ? ' pt-widget-demo' : '')
      const nextRoot = createEl('div', { className: cls, 'data-paper-template': 'widget' })
      if (root && root.parentNode === container) container.replaceChild(nextRoot, root)
      else { container.textContent = ''; container.append(nextRoot) }
      root = nextRoot
    }

    if (!forceReload && iframe && currentHtmlSignature === htmlSig) {
      const texSource = opts.inlineTextures || item.textures || {}
      const textures = await resolveTextures(texSource)
      if (disposed || version !== generation) return
      resolvedTextures = textures
      postProps('paper-widget:update')
      return
    }

    destroyFrame()
    currentHtmlSignature = htmlSig
    statusNode = createEl('div', { className: 'pt-widget-loading', text: '正在载入互动小组件…' })
    root.textContent = ''
    root.append(statusNode)

    let rawHtml = opts.inlineHtml
    if (rawHtml === undefined) {
      if (typeof opts.loadWidgetHtml !== 'function' || !item.widgetId) {
        statusNode.textContent = opts.block?.fallback || '小组件资源不可用'
        return
      }
      try {
        rawHtml = await opts.loadWidgetHtml(item.widgetId, item.widgetVersion)
      } catch (err) {
        if (!disposed && version === generation) statusNode.textContent = (opts.block?.fallback ? opts.block.fallback + '\n' : '') + '（加载失败：' + String(err?.message || err) + '）'
        return
      }
    }
    if (disposed || version !== generation) return
    if (!rawHtml || !rawHtml.trim()) {
      statusNode.textContent = opts.block?.fallback || '尚未提供小组件 HTML'
      return
    }

    if (!opts.demoMode) {
      const textures = await resolveTextures(opts.inlineTextures || item.textures || {})
      if (disposed || version !== generation) return
      resolvedTextures = textures
    }

    currentToken = randomToken()
    const frame = createEl('iframe', {
      className: 'pt-widget-frame' + (opts.demoMode ? ' pt-widget-frame-demo' : ''),
      sandbox: 'allow-scripts',
      referrerpolicy: 'no-referrer',
      title: item.name || '纸上剧场互动小组件',
      style: { height: opts.demoMode ? '620px' : '280px' }
    })
    frame.srcdoc = buildInjectedHtml(rawHtml, currentToken, Boolean(opts.demoMode))
    iframe = frame
    if (!opts.demoMode) {
      frames = createFrames(frame)
      frames.onVisibility(visible => send('paper-widget:visibility', { visible }))
    }
    root.append(frame)
    if (opts.demoMode && statusNode) { statusNode.remove(); statusNode = null }
  }

  window.addEventListener('message', onMessage)
  void ensureLoadedAndMount(true)

  return {
    get root() { return root },
    update(next) {
      if (disposed) return
      const prevPlain = opts.plain
      const prevHtml = opts.inlineHtml
      const prevDemo = opts.demoMode
      const prevVer = opts.block?.item?.widgetVersion
      const prevId = opts.block?.item?.widgetId
      opts = { ...opts, ...next }
      const mustReload = prevPlain !== opts.plain ||
        prevDemo !== opts.demoMode ||
        prevHtml !== opts.inlineHtml ||
        prevId !== opts.block?.item?.widgetId ||
        prevVer !== opts.block?.item?.widgetVersion
      void ensureLoadedAndMount(mustReload)
    },
    dispose() {
      disposed = true
      window.removeEventListener('message', onMessage)
      destroyFrame()
      root?.remove()
      root = null
    }
  }
}
