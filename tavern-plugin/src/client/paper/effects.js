// Executable code is owned by the host. An author can select an effect, never supply JS or shader source.
const base = '/api/dsh-tavern/vendor/runtime-assets/'
let gsap, three, rive
export function reduced() {
  return document.documentElement.dataset.dshMotion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function animatePaper(loadScript, element, template) {
  if (reduced() || !element) return () => {}
  let disposed = false, timeline
  // A cold download must never hide the text or replay an old interaction after the reader has moved on.
  const start = performance.now()
  gsap ??= loadScript(base+'paper/gsap-3.13.0.js').then(()=>window.gsap).catch(()=>{ gsap=null })
  gsap.then(api=>{
    if (!api || disposed || !element.isConnected || performance.now()-start > 250 || reduced()) return
    timeline = api.timeline({ defaults:{ease:'power3.out', clearProps:'transform,opacity'} })
    if (template==='ticket') timeline.from(element,{scale:1.45,opacity:0,rotation:-19,duration:.22})
    else if (template==='postcard') timeline.from(element,{rotationY:-78,opacity:.3,duration:.32})
    else {
      timeline.from(element,{y:14,opacity:.4,duration:.25})
      timeline.from(element.children,{y:6,opacity:0,duration:.18,stagger:.035},.04)
    }
  })
  return () => { disposed=true; timeline?.revert() }
}

function loop(draw, fps=24) {
  let last = -Infinity, frame
  function tick(t) {
    if (t-last>=1000/fps) { draw(t*.001); last=t }
    frame=requestAnimationFrame(tick)
  }
  frame=requestAnimationFrame(tick)
  return () => cancelAnimationFrame(frame)
}

// A translucent drifting wash above the original, selectable page. No image pixels are read back.
function mist(canvas) {
  const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:false,antialias:false})
  if (!gl) throw new Error('WebGL unavailable')
  const program=gl.createProgram()
  function attach(type,src) {
    const shader=gl.createShader(type)
    gl.shaderSource(shader,src)
    gl.compileShader(shader)
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  attach(gl.VERTEX_SHADER,'attribute vec2 p; varying vec2 uv; void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}')
  attach(gl.FRAGMENT_SHADER,`precision mediump float;
    varying vec2 uv;
    uniform float t;
    float hash(vec2 p){return fract(sin(dot(p,vec2(12.1,43.7)))*437.43);}
    float noise(vec2 p){
      vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
    }
    void main(){
      vec2 p=uv*vec2(4.,12.)+vec2(t*.13,0.);
      float n=noise(p)+.45*noise(2.7*p+noise(p-t*.1))+.2*noise(p*5.);
      float veil=(1.-smoothstep(.03,.36,abs(uv.y-.42+.065*n)))*.36*n;
      float sun=pow(max(0.,sin(4.*uv.x+uv.y+t*.45)),8.)*.08;
      gl_FragColor=vec4(1.,.96,.86,veil+sun);
    }`)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) { gl.deleteProgram(program); throw new Error('Shader unavailable') }
  const vertices=gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER,vertices)
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW)
  gl.useProgram(program)
  const p=gl.getAttribLocation(program,'p'), t=gl.getUniformLocation(program,'t')
  gl.enableVertexAttribArray(p)
  gl.vertexAttribPointer(p,2,gl.FLOAT,false,0,0)
  const stop=loop(time=>{gl.uniform1f(t,time%1000);gl.drawArrays(gl.TRIANGLES,0,3)},20)
  return ()=>{stop(); gl.deleteBuffer(vertices); gl.deleteProgram(program); gl.getExtension('WEBGL_lose_context')?.loseContext()}
}

function dust(PIXI, canvas) {
  const {width,height}=canvas
  const renderer=new PIXI.Renderer({ view:canvas, width,height, backgroundAlpha:0, antialias:true })
  const layer=new PIXI.Container()
  const points=Array.from({length:46},(_,i)=>{
    const dot=new PIXI.Graphics()
    const r=width*(.0011+i%4*.0004)
    dot.beginFill(0xffc25a,.18).drawCircle(0,0,r*3).endFill()
    dot.beginFill(0xffeead).drawCircle(0,0,r).endFill()
    return layer.addChild(dot)
  })
  const stop=loop(t=>{
    points.forEach((dot,i)=>{
      dot.x=width*((i*.618+t*.006)%1)
      dot.y=height*(.4+(i*.317%1)*.52+Math.sin(t*.76+i)*.033)
      dot.alpha=.52+Math.sin(i*4.7+t*1.6)*.46
    })
    renderer.render(layer)
  })
  return ()=>{stop();layer.destroy({children:true});renderer.destroy(false)}
}

// Bend a tessellated photograph towards the pointer. The original remains under the canvas.
function curl(THREE, canvas, image) {
  const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true})
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(42,canvas.width/canvas.height,.1,20)
  camera.position.z=1/Math.tan(21*Math.PI/180)
  const geometry=new THREE.PlaneGeometry(2*camera.aspect,2,32,10)
  const texture=new THREE.Texture(image)
  texture.colorSpace=THREE.SRGBColorSpace
  texture.needsUpdate=true
  const material=new THREE.MeshBasicMaterial({map:texture})
  scene.add(new THREE.Mesh(geometry,material))
  const pos=geometry.attributes.position
  let aim=0, bend=0
  function move(e) { const rect=canvas.getBoundingClientRect(); aim=(e.clientX-rect.left)/rect.width-.5 }
  function reset(){ aim=0 }
  const box=canvas.parentElement
  box.addEventListener('pointermove',move)
  box.addEventListener('pointerleave',reset)
  const stop=loop(t=>{
    bend+=(aim-bend)*.18
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i)/camera.aspect
      pos.setZ(i,(1-x*x)*(.07+.035*Math.sin(t)+bend*x*.52))
    }
    pos.needsUpdate=true
    renderer.render(scene,camera)
  })
  return ()=>{stop();box.removeEventListener('pointermove',move);box.removeEventListener('pointerleave',reset)
    geometry.dispose();material.dispose();texture.dispose();renderer.dispose();renderer.forceContextLoss()}
}

async function riveCanvas(canvas,item,signal,loadScript) {
  rive ??= loadScript(base+'paper/rive-2.61.0.js').then(()=>{
    const api=window.rive
    api.RuntimeLoader.setWasmUrl(base+'paper/rive-2.61.0.wasm')
    api.RuntimeLoader.setWasmFallbackUrl(null)
    return api
  }).catch(error=>{ rive=null; throw error })
  const [api,response]=await Promise.all([rive,fetch(item.rive,{signal})])
  if(!response.ok) throw new Error('Rive file unavailable')
  const buffer=await response.arrayBuffer()
  if(signal.aborted) return
  const animation=new api.Rive({
    canvas,buffer,autoplay:true,stateMachines:item.stateMachine,
    enableRiveAssetCDN:false,automaticallyHandleEvents:false,
    onLoad(){ if(!signal.aborted){animation.volume=0; animation.resizeDrawingSurfaceToCanvas() } },
    onLoadError(){ canvas.hidden=true }
  })
  return ()=>animation.cleanup()
}

// Only visible illustrations need to follow the reader. They share the
// existing app preference feed and one pair of browser listeners.
const visibleArt = new Set()
let stopWatching
function refreshArt() {
  for (const sync of visibleArt) sync()
}

export function setPreviewMotion(value) {
  if (typeof value !== 'boolean' || (document.documentElement.dataset.dshMotion === 'reduced') === value) return
  document.documentElement.dataset.dshMotion = value ? 'reduced' : ''
  refreshArt()
}

function setArtVisible(sync, visible) {
  if (visible) visibleArt.add(sync)
  else visibleArt.delete(sync)
  if (visibleArt.size && !stopWatching) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    const off = window.__dshTavernMotion?.subscribe?.(refreshArt)
    document.addEventListener('visibilitychange',refreshArt)
    reduce.addEventListener('change',refreshArt)
    stopWatching = () => {
      off?.()
      document.removeEventListener('visibilitychange',refreshArt)
      reduce.removeEventListener('change',refreshArt)
    }
  } else if (!visibleArt.size && stopWatching) {
    stopWatching()
    stopWatching = null
  }
}

export function watchArt({frame, image, item, effect, loadScript, loadPixi}) {
  if (!effect || effect==='still') return
  let disposed=false, running
  async function start(signal,canvas) {
    if(effect==='rive') return riveCanvas(canvas,item,signal,loadScript)
    if(effect==='mist') return mist(canvas)
    if(effect==='dust') {
      const pixi=await loadPixi()
      if(!signal.aborted) return dust(pixi,canvas)
    }
    if(effect==='curl'){
      three ??= import(base+'three/build/three.module.js').catch(error=>{three=null;throw error})
      const [api]=await Promise.all([three,image.decode()])
      if(!signal.aborted) return curl(api,canvas,image)
    }
  }
  function sync() {
    if(!visibleArt.has(sync) || document.hidden || reduced()){
      running?.abort()
      running=null
      return
    }
    if(running) return
    const owner=running=new AbortController(), {signal}=owner
    const canvas=document.createElement('canvas')
    canvas.width=Math.min(1200,Math.max(320,Math.round(frame.clientWidth*devicePixelRatio)))
    canvas.height=Math.min(1200,Math.max(1,Math.round(canvas.width*image.height/(image.width||1)))) || 300
    canvas.dataset.effect=effect
    canvas.setAttribute('aria-hidden','true')
    frame.append(canvas)
    signal.addEventListener('abort',()=>canvas.remove(),{once:true})
    start(signal,canvas).then(dispose=>{
      if(signal.aborted) dispose?.()
      else if(dispose) signal.addEventListener('abort',dispose,{once:true})
    }).catch(()=>{canvas.remove()})
  }
  const observer=new IntersectionObserver(entries=>{
    if(disposed) return
    setArtVisible(sync,entries[entries.length-1].isIntersecting)
    sync()
  })
  observer.observe(frame)
  return ()=>{
    disposed=true
    observer.disconnect()
    setArtVisible(sync,false)
    running?.abort()
  }
}
