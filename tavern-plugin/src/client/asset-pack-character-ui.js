// shared figure image, preview and crop authoring; no card-level character editor.
const IMAGE_LIMIT=12*1024*1024, IMAGE_KEPT={'image/png':'png','image/webp':'webp'};
const DEFAULT_AVATAR_CROP={x:0.3,y:0,w:0.4,h:0.21};
// sample only at explicit authoring ingress, never in a thumbnail/read effect.
async function figureAutoValue(binding,pack,figure,imported) {
  const source=figureAutoSource(figure,pack.sprites);
  if(!source)return FIGURE_AUTO_NEUTRAL;
  if(imported?.hash===source.hash&&imported.sprite===source.sprite){
    if(imported.autoColor)return imported.autoColor;
    const bitmap=await createImageBitmap(new Blob([imported.bytes],{type:imported.mime}));
    try{return figureBitmapAutoColor(bitmap,source.sprite,document.createElement('canvas'));}finally{bitmap.close();}
  }
  const media=await binding.previewMedia({packId:pack.manifest.id,hash:source.hash});
  try {
    const response=await fetch(media.url);if(!response.ok)throw new Error((globalThis.__dshTavernT?.("assetPackCharacterUi.3264910c") ?? "无法读取自动取色图片"));
    const bitmap=await createImageBitmap(await response.blob());
    try{return figureBitmapAutoColor(bitmap,source.sprite,document.createElement('canvas'));}finally{bitmap.close();}
  }finally{media.release();}
}
async function figureAutoPatch(binding,pack,before,after,imported) {
  if(JSON.stringify(figureAutoSource(before,pack.sprites))===JSON.stringify(figureAutoSource(after,pack.sprites)))return {};
  return {autoColor:await figureAutoValue(binding,pack,after,imported)};
}
// One CAS metadata publication per imported pack; a partial calculation is never saved.
async function fillImportedFigureColors(binding,pack) {
  const fileUpdates=new Map();
  for(const figure of Object.values(pack.figures))if(!figure.autoColor){
    const next={...figure,autoColor:await figureAutoValue(binding,pack,figure)};
    fileUpdates.set('figures/'+figure.id+'.json',new TextEncoder().encode(JSON.stringify(next)));
  }
  return fileUpdates.size?binding.service.patchPack({packId:pack.manifest.id,expectedRevision:pack.revision,fileUpdates}):{snapshot:pack};
}
// Draw every attempt from the decoded original. The first WebP keeps the whole canvas at native size.
async function fitGeneratedAvatar(bitmap,limit) {
  const canvas=document.createElement('canvas');
  for(let attempt=0,scale=1;attempt<5;attempt++){
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const g=canvas.getContext('2d');
    if(!g)throw new Error('无法创建头像画布');
    g.imageSmoothingQuality='high';g.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.95));
    if(!blob?.size||blob.type!=='image/webp')throw new Error('浏览器无法编码透明 WebP');
    if(blob.size<=limit)return {blob,width:canvas.width,height:canvas.height};
    scale*=Math.min(0.9,0.96*Math.sqrt(limit/blob.size));
  }
  throw new Error('等比缩小后仍超过头像上限');
}
// Browser image intake: PNG/WebP pass through; any other still the browser decodes (JPEG, GIF — its first frame —,
// BMP, AVIF…) is re-encoded (WebP, else PNG) because the pack only stores PNG/WebP. Dimensions, alpha and size are
// measured here for the §7.2 warnings.
async function browserPrepareImage(file,kind,sampleColor=true,avatarLimit=Infinity) {
  const kept=IMAGE_KEPT[file?.type]||(/\.png$/i.test(file?.name)?'png':/\.webp$/i.test(file?.name)?'webp':'');
  if(kept&&file.size>IMAGE_LIMIT)throw new Error((globalThis.__dshTavernT?.("assetPackCharacterUi.e997593c") ?? "图片过大（上限 12 MiB）"));
  const bitmap=await createImageBitmap(file).catch(()=>{throw new Error((globalThis.__dshTavernT?.("assetPackCharacterUi.249bcd08") ?? "读不出这张图片，请换成 PNG、JPG 或 WebP 图片"));}),width=bitmap.width,height=bitmap.height;
  try {
  if(width>8192||height>8192||width*height>32*1024*1024)throw new Error((globalThis.__dshTavernT?.("assetPackCharacterUi.982ed75f") ?? "图片尺寸过大（上限 8192 像素、总计 32 MP）"));
  const canvas=(w,hgt)=>{const c=document.createElement('canvas');c.width=w;c.height=hgt;return c;};
  let blob=file,ext=kept;
  if(!kept){
    const c=canvas(width,height);c.getContext('2d').drawImage(bitmap,0,0);
    blob=await new Promise(resolve=>c.toBlob(resolve,'image/webp',0.92));ext='webp';
    if(!blob||blob.type!=='image/webp'){blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));ext='png';}
    if(!blob)throw new Error((globalThis.__dshTavernT?.("assetPackCharacterUi.f0cdfa41") ?? "没能转换这张图片，请换成 PNG 或 WebP 图片"));
    if(blob.size>IMAGE_LIMIT)throw new Error((globalThis.__dshTavernT?.("assetPackCharacterUi.c80a5b1e") ?? "图片转换后过大（上限 12 MiB）"));
  }
  const hasAlpha=source=>{
    const side=64,g=canvas(side,side).getContext('2d');g.drawImage(source,0,0,side,side);
    const data=g.getImageData(0,0,side,side).data;for(let i=3;i<data.length;i+=4)if(data[i]<250)return true;
    return false;
  };
  const alpha=hasAlpha(bitmap);
  let fit,autoColor;
  if(kind==='avatar'&&alpha&&file.size>avatarLimit){
    const result=await fitGeneratedAvatar(bitmap,avatarLimit);blob=result.blob;ext='webp';
    fit={originalWidth:width,originalHeight:height,width:result.width,height:result.height,size:blob.size};
  }
  if(fit||sampleColor&&(kind==='avatar'||kind==='sprite')){
    // Sample the committed encoding, so JPEG intake and a later offline fill agree.
    const sample=blob===file?bitmap:await createImageBitmap(blob);
    try{
      if(fit&&!hasAlpha(sample))throw new Error('优化后的头像没有保留透明底');
      if(sampleColor)autoColor=figureBitmapAutoColor(sample,kind==='sprite',canvas(1,1));
    }finally{if(sample!==bitmap)sample.close();}
  }
  const warnings=[];
  if(kind==='sprite'&&!alpha)warnings.push((globalThis.__dshTavernT?.("assetPackCharacterUi.542a8366") ?? "这张图没有透明背景，舞台上会显示整块底色"));
  if(kind==='sprite'&&height<800)warnings.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackCharacterUi.3c787037", { p0: height }) : ('图片较小（高 '+height+'px），舞台上可能发糊')));
  if(kind==='avatar'&&width!==height)warnings.push((globalThis.__dshTavernT?.("assetPackCharacterUi.491ae19a") ?? "头像不是正方形，显示时会居中裁切"));
  return {bytes:new Uint8Array(await blob.arrayBuffer()),descriptor:{ext,mime:'image/'+ext,size:blob.size},width:fit?.width??width,height:fit?.height??height,warnings,autoColor,hasAlpha:alpha,fit};
  } finally { bitmap.close?.(); }
}
const newResourceKey=prefix=>prefix+'-'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
// A sprite this page can rewrite: a mouthless layered static manifest whose states are single stage images.
const imagePublisher=assetImagePublication.create({emotionState,newResourceKey});
const {simpleSpriteImages,spriteStateStatic,spriteSlotTakesStill,spriteManifestPaths,addSpriteStill,removeSpriteEmotion,ownSpriteDefinition,replaceOutfitSprite}=imagePublisher;
// Which image an emotion slot shows (pack-avatar.cjs precedence, without fallbacks to other slots): its uploaded
// avatar (already framed), else the crop of its own sprite state (manual state > manual outfit > auto > default).
function spriteCropFor(outfit,stateId) { return packSpriteCrop(outfit,stateId)||DEFAULT_AVATAR_CROP; }
// a 差分 without pictures keys its own head shot (an avatar-only 差分)
function outfitImageId(outfit,id) { return outfit?.sprite?.imagePools ? outfit.sprite.imagePools[id]?.defaultImageId ?? (outfit.avatars?.[id] ? id : undefined) : id; }
function emotionState(outfit,manifest,id) {
  if(outfit?.sprite?.imagePools){const pool=outfit.sprite.imagePools[id];return pool?spriteEmotionState(manifest,pool.defaultImageId):null;}
  const own=manifest?.emotions?.[id];return own?{id,...own}:null;
}
function emotionSlot(figure,sprites,id,outfit=figure?.outfits?.find(o=>o.enabled)) {
  if(!outfit)return null;
  const imageId=outfit.sprite?.imagePools?.[id]?.defaultImageId||id;
  if(outfit.avatars?.[imageId])return {hash:outfit.avatars[imageId],crop:null,avatar:true};
  const state=emotionState(outfit,sprites?.[outfit.sprite?.manifestKey],id);
  const hash=state&&outfit.sprite.assets?.[state.stage?.src||state.src];
  if(hash)return {hash,stateId:state.id,crop:spriteCropFor(outfit,state.id)};
  if(outfit.live2d?.emotionMap?.[id])return {live2d:true};
  return null;
}

// ---------- Live2D (panel-ui-design.md §六之三) ----------
// library preview prefers Live2D; cast appearance never mutates the figure.
function figureForm(info) {
  const o=info.outfit;if(!o)return null;
  return o.live2d?'live2d':o.sprite?'sprite':null;
}
// A pack Live2D emotionMap entry is an expression name or {expression?, motion?} (asset-packs.md).
const live2dExpression=entry=>typeof entry==='string'?entry:entry&&typeof entry.expression==='string'?entry.expression:'';
const live2dMotion=entry=>entry&&typeof entry==='object'&&typeof entry.motion==='string'?entry.motion:'';
// The injected preview kit (client: live2d-preview.js) gets a source that leases the bundle through the pack
// transport and resolves the Cubism Core URL once per binding. Without the kit (tests, other harnesses) previews
// fall back to static pictures and an expression list.
const live2dRuntimes=new WeakMap();
// Live2D is usable once both imported pieces are in (installed; older hosts report the Core alone).
const live2dReady=status=>status&&status.installed!==false&&status.core||'';
// Model bytes and framing own previews, not the pack's metadata/CAS revision.
const live2dIdentity=(pack,outfit)=>JSON.stringify([pack?.manifest.id,outfit?.live2d?.bundleKey,pack?.manifest.bundles?.[outfit?.live2d?.bundleKey]?.contentHash,outfit?.live2d?.anatomy||null]);
function live2dSource(ctx,info) {
  const bundleKey=info.outfit?.live2d?.bundleKey,svc=ctx.binding.service;
  if(!live2dKit||!bundleKey||typeof svc?.leaseBundle!=='function'||typeof ctx.binding.rpc!=='function')return null;
  const packId=info.ref.packId;
  // the outfit's calibrated head anchors the face / bust snapshots (canvas fractions).
  return {identity:live2dIdentity(info.pack,info.outfit),anatomy:info.outfit.live2d.anatomy||null,
    async open(){
      let runtime=live2dRuntimes.get(ctx.binding);
      if(!runtime){runtime=ctx.binding.rpc('getLive2dRuntime',{});live2dRuntimes.set(ctx.binding,runtime);runtime.then(value=>{if(!live2dReady(value))live2dRuntimes.delete(ctx.binding);},()=>live2dRuntimes.delete(ctx.binding));}
      const [core,lease]=await Promise.all([runtime.then(live2dReady),svc.leaseBundle({packId,bundleKey})]);
      return {url:lease.url,core,close:()=>{svc.releaseLease?.(lease.ticket);}};
    }};
}
// Expression face snapshots for the grid: 'loading' → 'ready' (name → url) or 'failed' (the grid becomes a list).
// `frame`: 'face' (square) or 'bust' (3:4 outfit tile); both use the same head anchor as the static pictures.
function useLive2dShots(source,names,frame='face') {
  // an optional Core install retries missing snapshots without reopening the library.
  const coreRevision=live2dKit?.useRevision?.();
  const identity=source?.identity||'',key=frame+'\u0002'+[...new Set(names)].sort().join('\u0001');
  const [state,setState]=React.useState(()=>({key:'',status:'idle',shots:{}}));
  React.useEffect(()=>{
    if(!source||!live2dKit?.snapshots){setState({key,status:'failed',shots:{}});return;}
    const cached=live2dKit.snapshots.peek(identity,names,frame);
    if(names.every(n=>cached[n||'']))return setState({key,status:'ready',shots:cached});
    let live=true;setState({key,status:'loading',shots:cached});
    live2dKit.snapshots.request(source,names,frame).then(shots=>{if(live)setState({key,status:'ready',shots});},error=>{if(live){console.warn('Live2D snapshots',error);setState({key,status:'failed',shots:{}});}});
    return()=>{live=false;};
  },[identity,key,coreRevision]);
  if(state.key===key)return state;
  // First render (or new names): faces already snapshotted paint now rather than after an empty frame.
  if(!source||!live2dKit?.snapshots)return {status:'failed',shots:{}};
  const cached=live2dKit.snapshots.peek(identity,names,frame);
  return {status:names.every(n=>cached[n||''])?'ready':'loading',shots:cached};
}

// The one row grammar of the modal: icon + short name in a fixed label column, the control fills the rest
// (same height and left edge for every control). `htmlFor` makes the name the label of the first native control.
function Row({icon,label,htmlFor,help,className,children,...rest}) {
  return h('div',{className:'ap-form-row'+(className?' '+className:''),...rest},
    h('span',{className:'ap-form-label'},icon&&h(Glyph,{name:icon}),htmlFor?h('label',{htmlFor},label):h('span',null,label),help&&h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: label }) : (label+' 说明'))})),
    h('div',{className:'ap-form-control'},children));
}
// the shared `fork-edit` look (plain text at rest; tint, caret and ✎ on hover).
// `onDone` (TitleEdit): called once the edit is over — saved (Enter, leaving) or put back (Esc, which then never reaches the window).
function CommitInput({value,onCommit,validate,multiline,count,onDone,...props}) {
  const [edit,setEdit]=React.useState(null),[error,setError]=React.useState(''),confirmed=React.useRef(null);
  const draft=edit?.text??value,failure=React.useRef(null);
  // A success and the next failure can render together. Only a later refresh invalidates that failed edit.
  React.useEffect(()=>{
    if(!edit?.failed)failure.current=null;
    else if(failure.current?.edit!==edit)failure.current={edit,value};
    else if(failure.current.value!==value)setEdit(null);
  },[edit,value]);
  function change(e){
    const text=e.target.value;
    setEdit(text===value&&!confirmed.current?null:{text});setError('');
  }
  function save(sent){
    const result=onCommit(sent.text);
    // Local setters and the optimistic pack title own their value immediately.
    if(!result?.then){setEdit(null);return;}
    confirmed.current=sent;
    result.then(saved=>{
      // The original writer reads the latest revision. Finish its last confirmed change even
      // after switching items: useTask can withhold the result when the sheet has closed.
      const last=confirmed.current;
      confirmed.current=null;
      if(last.text!==sent.text)return save(last);
      setEdit(current=>{
        if(current!==last)return current;
        return saved===undefined?{text:last.text,failed:true}:null;
      });
    });
  }
  function commit(){
    const problem=validate?.(draft)||'';setError(problem);if(problem)return false;
    // Only a confirmed edit can follow a pending write, including a return to the old value.
    if(edit&&confirmed.current)confirmed.current=edit;
    else if(draft!==value)save(edit);
    return true;
  }
  return h(React.Fragment,null,h(multiline?'textarea':'input',{...props,className:'fork-edit'+(props.className?' '+props.className:''),value:draft,'aria-invalid':!!error||undefined,onChange:change,onBlur:()=>{if(commit())onDone?.('blur');},
    onKeyDown:e=>{if(!multiline&&e.key==='Enter'){e.preventDefault();if(commit())onDone?.('enter');}
      if(e.key==='Escape'&&(onDone||draft!==value)){e.stopPropagation();setEdit(null);setError('');onDone?.('escape');}}}),count&&h('span',{className:'ap-counter','data-over':[...String(draft||'')].length>count||undefined},[...String(draft||'')].length+' / '+count),error&&h('span',{className:'ap-field-error',role:'alert'},error));
}
// A title (a pack's, an entry's, a figure's name) reads as plain text with a small ✎ beside it (owner 12-19: no box at rest);
// the ✎ turns it into the name field (CommitInput), focused and selected. Enter or leaving saves, Esc puts it back; either
// way it is text again, and after a key the ✎ has the focus. `text`: what the title shows at rest (default the value).
// `nameKey` (an entry's id): openTitleEdit(key) opens that title as soon as it is shown — 新建 opens the new entry named.
const titleEditAsk={key:null,listeners:new Set()};
function openTitleEdit(key){titleEditAsk.key=key;titleEditAsk.listeners.forEach(listen=>listen());}
function TitleEdit({value,text,label,validate,onCommit,nameKey,inputClassName='ap-title-input'}) {
  const [editing,setEditing]=React.useState(false),pencil=React.useRef(null),refocus=React.useRef(false);
  React.useEffect(()=>{if(nameKey==null)return;
    const claim=()=>{if(titleEditAsk.key===nameKey){titleEditAsk.key=null;setEditing(true);}};
    claim();titleEditAsk.listeners.add(claim);return()=>{titleEditAsk.listeners.delete(claim);};},[nameKey]);
  React.useEffect(()=>{if(!editing&&refocus.current){refocus.current=false;pencil.current?.focus?.();}},[editing]);
  if(editing)return h('span',{className:'ap-title is-editing'},
    h(CommitInput,{className:inputClassName,'aria-label':label,value,validate,onCommit,autoFocus:true,onFocus:e=>e.target.select?.(),
      onDone:how=>{refocus.current=how!=='blur';setEditing(false);}}));
  const shown=text??value,editLabel=globalThis.__dshTavernT?.("assetPackCharacterUi.9b5dbc03",{p0:label})??('修改'+label);
  return h('span',{className:'ap-title'},h('span',{className:'ap-title-text',title:shown},shown),
    h('button',{ref:pencil,type:'button',className:'ap-icon-button ap-title-pencil','aria-label':editLabel,title:editLabel,onClick:()=>setEditing(true)},h(Glyph,{name:'edit'})));
}
// `text` (optional) is a shorter visible caption; the input keeps the full accessible name.
function UploadButton({label,text,onFile,disabled,primary}) {
  return h('label',{className:'ap-file-button'+(primary?' is-accent':''),'data-disabled':disabled||undefined,title:text?label:undefined},text?h(React.Fragment,null,h(Glyph,{name:'upload'}),text):label,h('input',{type:'file',accept:IMAGE_ACCEPT,'aria-label':label,disabled,onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)onFile(file);}}));
}
function useUpload() {
  const [busy,setBusy]=React.useState(''),[error,setError]=React.useState(''),[warnings,setWarnings]=React.useState([]);
  async function run(label,fn){setBusy(label);setError('');setWarnings([]);try{const result=await fn();if(Array.isArray(result))setWarnings(result);return true;}catch(e){setError(errorText(e));return false;}finally{setBusy('');}}
  const lines=h(React.Fragment,null,busy&&h('p',{className:'ap-loading',role:'status'},h(Spinner),busy),
    warnings.map(w=>h('p',{key:w,className:'ap-warn'},w)),error&&h('p',{className:'ap-alert',role:'alert'},error));
  return {busy,run,lines};
}
// the old 头像裁切 editor (a crop rectangle stored on the 立绘, shown only
// while no avatar file existed) is gone; 「从立绘裁切…」 frames the 立绘 into an avatar file (figure editor, ImageFramer).
// Where a stored crop came from (the figure editor's head box trusts an author's crop over estimated anatomy).
function cropSource(outfit,stateId){const s=outfit?.sprite;if(s?.avatarCrop?.[stateId])return 'state';if(outfit?.avatarCrop)return 'outfit';if(s?.avatarCropAuto?.[stateId])return 'auto';return 'default';}
// A thumbnail with small round icon buttons pinned to its corners (`pos`: br / bl / tr). An action with `onFile` is an
// image upload (a label around a hidden file input, so it stays keyboard-reachable); the rest are icon buttons.
function MediaTile({className,actions=[],children}) {
  return h('span',{className:'ap-media'+(className?' '+className:'')},children,
    actions.filter(Boolean).map(a=>a.onFile?h(IconUpload,{key:a.label,...a}):
      h(Button,{key:a.label,className:'ap-overlay','data-pos':a.pos,'aria-label':a.label,title:a.label,disabled:a.disabled,onClick:a.onClick},h(Glyph,{name:a.icon}))));
}
// Image upload as an icon: pinned to a thumbnail corner (`pos`) or a plain icon button in a tool group.
function IconUpload({label,onFile,disabled,pos,icon='upload'}) {
  return h('label',{className:(pos?'ap-overlay':'ap-icon-button')+' ap-file-button','data-pos':pos,'data-disabled':disabled||undefined,title:label},h(Glyph,{name:icon}),
    h('input',{type:'file',accept:IMAGE_ACCEPT,'aria-label':label,disabled,onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)onFile(file);}}));
}
