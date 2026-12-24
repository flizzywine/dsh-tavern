// figure-owned authoring (character v3). Every edit uses the pack modal's serialized CAS writer.
// Layout: desktop and phone are designed separately.
// Desktop: the list is its own column; the figure is one scrolling page — a fixed-size preview card pinned on its left
// (content scaled to fit, never cut), and beside it the name + lamp slot, one strip of labelled properties (身高 / 形象色 /
// 声音 / 语言), 服装 (head-and-shoulders tiles, each with its own lamp, then a dashed ＋ tile; the selected tile's 触发策略 and
// 触发词 are labelled properties under the grid, v3.1 r2) and 差分. Each outfit has three separate assets — Live2D, 立绘, 头像 — each with a variant per emotion of the one
// emotion list; the 差分 header switches which asset the roster, the open emotion and the preview show. Empty slots carry
// an upload badge (pick → frame / zoom → upload). Phone: a top bar (‹, the name, the lamp slot), the preview, then the
// properties as aligned rows. No raw JSON, no internal ids, no native controls.
function figureEditorEmotions(figure) {
  return (figure.emotions||[]).map(row=>({...row,label:row.label??(globalThis.__dshTavernT?.("assetPackFigureUi.d57fe43c") ?? "无差分"),color:(typeof bubbleMoodBadge==='function'?bubbleMoodBadge(row.id,[row])?.color:null)||'var(--fork-ink-3)'}));
}
// the fallback is the token --fork-figure-fallback (same grey as before).
const figureColor=figure=>figure.imageColor??figure.autoColor??'var(--fork-figure-fallback)';
// no preset palette; the picker offers shades of the image colour (InlineColor).
// Outfit trigger words that only repeat an internal key (「mb-casual03」 of 「cocoa-mb-casual03」), the outfit's own name or
// the figure's name / aliases (default triggers already) are not shown; they stay in the data untouched (the editor never re-adds names or ids as words).
function outfitWordReason(outfit,word,figure) {
  const w=String(word).toLowerCase(),key=String(outfit.key||'').toLowerCase();
  if(w===key||key.endsWith('-'+w))return (globalThis.__dshTavernT?.("assetPackFigureUi.3f667745") ?? "这套服装的内部代号");
  if(word===outfit.label)return (globalThis.__dshTavernT?.("assetPackFigureUi.594ee091") ?? "这套服装的名字");
  return word===figure?.name||figure?.aliases?.includes(word)?(globalThis.__dshTavernT?.("assetPackFigureUi.c358e167") ?? "人物的名字或触发词"):'';
}
const outfitWordHidden=(outfit,word,figure)=>!!outfitWordReason(outfit,word,figure);
// a typed word that is already a default trigger is not stored (the row would not show it): say so instead.
const outfitWordsProblem=(outfit,figure,problem)=>words=>{
  const word=words.find(w=>outfitWordHidden(outfit,w,figure));
  return word?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.436df7a6", { p0: word, p1: outfitWordReason(outfit,word,figure) }) : (`「${word}」是${outfitWordReason(outfit,word,figure)}，默认就会触发，不用再加`)):problem(words);
};
// every outfit tile is head-and-shoulders by one rule, for static
// pictures and Live2D snapshots alike (LIVE2D_FRAMES.bust): a 3:4 box, the head (top → chin) 42% of its height
// starting at 12%, centred on the face. The static head box is the calm picture's calibrated anatomy (fractions), else its
// face crop; the picture's own size is read when it loads, so no manifest size is needed.
const OUTFIT_BUST={head:0.42,top:0.12,aspect:0.75};
// the cast faces (舞台设置 grid, 角色 sheet, figure picker) are one square head-and-shoulders
// frame by the same head anchor, whatever pack they come from (no mix of face circles, half bodies and chest crops).
// `below` caps what shows under the chin at a share of the figure's height. A chibi's head
// box is a third of its body, so 0.45 head below the chin showed the whole little body (大肥鱼) while everyone else showed
// shoulders; with the cap every proportion shows shoulders and a big head simply fills more of the frame.
const CAST_FACE={head:0.62,top:0.1,aspect:1,below:0.07};
function fitFrame(frame,headH,figureH) {
  if(!frame.below||!(figureH>headH))return frame;
  const need=(1-frame.top)/(1+frame.below*figureH/headH);
  return need>frame.head?{...frame,head:need}:frame;
}
// The head box of one sprite state (canvas fractions). Precedence (r4): calibrated anatomy → the author's crop (state or
// outfit) → estimated anatomy → automatic / default crop. An estimated head starts at the top of the figure, so big
// ribbons, wings or a hat shrank the face; the author's crop is where the face really is.
function spriteHead(outfit,stateId,hash) {
  const measured=outfit.extensions?.['dsh.avatar-heads']?.[stateId];
  if(hash&&measured?.media===hash)return {head:{top:measured.headTop,chin:measured.chin,cx:measured.faceRect[0]+measured.faceRect[2]/2,fig:measured.figureHeight},sure:true};
  const a=outfit.sprite?.anatomy?.[stateId]||outfit.sprite?.anatomy?.[outfit.defaultEmotion]||{},crop=spriteCropFor(outfit,stateId),cropX=crop.x+crop.w/2,manual=['state','outfit'].includes(cropSource(outfit,stateId));
  const cheeks=a.cheeks?.left&&a.cheeks?.right?(a.cheeks.left[0]+a.cheeks.right[0])/2:null,face=Array.isArray(a.faceRect)?a.faceRect[0]+a.faceRect[2]/2:null;
  // A head derived from the figure height alone (headTop = figureTop, one head of headsPerBody) does not locate the face.
  const per=Number(a.headsPerBody),feet=Number.isFinite(a.feet)?a.feet:a.visibleBottom,derived=per>0&&Number.isFinite(feet)&&Math.abs(a.headTop-a.figureTop)<0.002&&Math.abs((a.chin-a.headTop)-(feet-a.figureTop)/per)<0.004;
  const anatomy=Number.isFinite(a.headTop)&&Number.isFinite(a.chin)&&a.chin>a.headTop,calibrated=anatomy&&a.source!=='estimated'&&!derived;
  // The drawn figure's height (canvas fraction) lets CAST_FACE cap the body under the chin; unknown without anatomy.
  const fig=Number.isFinite(a.figureTop)&&Number.isFinite(feet)&&feet>a.figureTop?feet-a.figureTop:undefined;
  const fromCrop={...packCropHead(crop),cx:cropX,fig};
  if(calibrated)return {head:{top:a.headTop,chin:a.chin,cx:cheeks??face??cropX,fig},sure:true};
  if(manual)return {head:fromCrop,sure:true};
  if(anatomy)return {head:{top:a.headTop,chin:a.chin,cx:cheeks??face??cropX,fig},sure:false};
  return {head:fromCrop,sure:false};
}
function stateBust(outfit,state) {
  const src=state?.stage?.src||state?.src,hash=src&&outfit?.sprite?.assets?.[src];
  return hash?{hash,...spriteHead(outfit,state.id,hash)}:null;
}
// A still's picture: one leased image. `thumbnail` is a host thumbnail tier (256 / 512 / 1024) to try before the original.
function useStillPicture(binding,packId,hash,thumbnail=false) {
  return useLeasedMedia(binding,packId,hash,thumbnail);
}
function figureOutfitView(figure,outfit) { return outfit && outfit.defaultEmotion === undefined ? {...outfit,defaultEmotion:figure.emotions?.[0]?.id} : outfit; }
function outfitHead(outfit,manifest,emotion=outfit?.defaultEmotion) { return outfit?.sprite?stateBust(outfit,packAvatarState(outfit,manifest,emotion)):null; }
function bustStyle(head,W,H,frame=OUTFIT_BUST) {
  const box=bustBox(head,W,H,frame);
  return {position:'absolute',maxWidth:'none',width:100*W/box.w+'%',height:100*H/box.h+'%',left:-100*box.x/box.w+'%',top:-100*box.y/box.h+'%'};
}
// a leased picture that ends — the lease was refused
// (useLeasedUrl swallowed that, so the spinner never stopped) or the image itself fails to load — retries once with a
// fresh lease, then reports `failed`; the caller shows an empty dashed slot instead of an endless spinner.
function useLeasedMedia(binding,packId,hash,thumbnail=false) {
  const key=packId+'\n'+hash,cached=hash?peekMedia(binding,packId,hash):null,[state,setState]=React.useState(null),[attempt,setAttempt]=React.useState(0);
  React.useEffect(()=>{if(!hash||thumbnail&&attempt===0)return;if(!binding.previewMedia){setState({key,failed:true});return;}let active=true,release=null;
    holdMedia(binding,packId,hash).then(media=>{if(!active)media.release();else{release=media.release;setState({key,url:media.url});}}).catch(()=>{if(active)setState({key,failed:true});});
    return()=>{active=false;release?.();};},[binding,packId,hash,attempt,thumbnail]);
  const mine=state?.key===key?state:null,failed=!!mine?.failed;
  const broken=()=>{if(!thumbnail||attempt>0)dropMedia(binding,packId,hash);if(attempt<(thumbnail?2:1)){setState(null);setAttempt(attempt+1);}else setState({key,failed:true});};
  return {url:!hash||failed?null:thumbnail&&attempt===0?thumbUrl({packId,hash,size:thumbnail}):mine?.url||cached||null,failed,broken};
}
// a bust tile paints a small picture cut from the sprite once —
// the bytes decoded off the main thread (createImageBitmap on the fetched blob), the head-and-shoulders box drawn at tile
// size, encoded off-thread (toBlob) — instead of every tile scaling the full-size sprite (≈ 1 MB WebP, thousands of px)
// by CSS. Shared by picture + head + frame for the page's lifetime (bounded LRU); at most three are made at a time. A
// cached thumbnail paints in the tile's first frame without leasing the sprite. Without the APIs (tests, old hosts) the
// tile keeps the CSS crop of the full picture.
const BUST_THUMB={limit:240,jobs:3},bustThumbs=new Map(),bustThumbWait=[];let bustThumbActive=0;
const bustThumbsSupported=()=>typeof createImageBitmap==='function'&&typeof fetch==='function'&&typeof document!=='undefined'&&!!document.createElement&&typeof URL!=='undefined'&&typeof URL.createObjectURL==='function';
// The frame's box in picture pixels (the inverse of bustStyle).
function bustBox(head,W,H,frame) {
  if(head.whole){const h=Math.max(H,W/frame.aspect),w=h*frame.aspect;return {x:(W-w)/2,y:(H-h)/2,w,h,aspect:frame.aspect};}
  frame=fitFrame(frame,head.chin-head.top,head.fig);
  const s=frame.head/Math.max(1e-6,(head.chin-head.top)*H),w=frame.aspect/s,hgt=1/s;
  return {x:head.cx*W-w/2,y:head.top*H-frame.top/s,w,h:hgt,aspect:frame.aspect};
}
const bustThumbKey=(bust,frame,limit)=>bust&&limit?bust.hash+'\n'+[bust.head.top,bust.head.chin,bust.head.cx,bust.head.fig??'',bust.head.whole||false,frame.head,frame.top,frame.aspect,frame.below??'',limit].join(','):'';
// a bust is cut at its box's height in device pixels (in 64 px steps, so tiles of one size
// share it), from the host thumbnail tier whose height still holds that cut (the head box is a small share of a 立绘:
// a 256 px thumbnail left ~40 px of face for a 156 px tile). The box is the art's parent, measured once laid out; the last
// height per frame is remembered so a later tile finds its cached bust in its first frame.
const bustLimits=new Map();
function bustSource(bust,frame,limit) {
  if(bust.head.whole)return thumbTier(limit);
  const headH=bust.head.chin-bust.head.top,share=headH>0?headH/fitFrame(frame,headH,bust.head.fig).head:1;
  return thumbTier(limit/Math.min(1,share));
}
function useBustLimit(frame) {
  const probe=React.useRef(null),[limit,setLimit]=React.useState(()=>bustLimits.get(frame)||0);
  (React.useLayoutEffect||React.useEffect)(()=>{
    const next=Math.max(64,Math.ceil((probe.current?.parentElement?.offsetHeight||0)*screenDpr()/64)*64);bustLimits.set(frame,next);if(next!==limit)setLimit(next);},[frame]);
  return {probe,limit};
}
const peekBustThumb=key=>key&&bustThumbs.get(key)?.url||null;
// after a reload the first 舞台设置 open spent ~80 ms of main thread per tile on the high-quality
// downscale of the full sprite. A worker now decodes, crops, scales (the same box and smoothing as bustBox) and encodes on
// an OffscreenCanvas; the main thread only fetches the blob. Hosts without module-less blob workers keep the old path.
const BUST_THUMB_WORKER=`${fitFrame.toString()}\n${bustBox.toString()}\nself.onmessage=async({data:{id,blob,head,fit,limit}})=>{let bitmap=null;try{bitmap=await createImageBitmap(blob);
const {x,y,w,h}=bustBox(head,bitmap.width,bitmap.height,fit);
const outH=Math.max(1,Math.round(Math.min(limit,h))),outW=Math.max(1,Math.round(outH*fit.aspect)),canvas=new OffscreenCanvas(outW,outH),g=canvas.getContext('2d');
g.imageSmoothingQuality='high';g.drawImage(bitmap,x,y,w,h,0,0,outW,outH);self.postMessage({id,blob:await canvas.convertToBlob({type:'image/webp',quality:0.9})});}
catch(error){self.postMessage({id,error:String(error&&error.message||error)});}finally{if(bitmap)bitmap.close();}};`;
const bustThumbOffThread=(()=>{let worker=null,broken=typeof Worker!=='function'||typeof OffscreenCanvas!=='function',seq=0;const calls=new Map();
  const fail=error=>{broken=true;worker=null;for(const call of calls.values())call.no(error);calls.clear();};
  return (blob,head,frame,limit)=>{
    if(broken)return null;
    try{if(!worker){const source=URL.createObjectURL(new Blob([BUST_THUMB_WORKER],{type:'text/javascript'}));worker=new Worker(source);URL.revokeObjectURL(source);
      worker.onmessage=({data})=>{const call=calls.get(data.id);if(!call)return;calls.delete(data.id);data.blob?call.done(data.blob):call.no(new Error(data.error||'thumbnail failed'));};
      worker.onerror=event=>{event.preventDefault?.();fail(new Error('thumbnail worker unavailable'));};}}
    catch(error){fail(error);return null;}
    const id=++seq,fit=fitFrame(frame,head.chin-head.top,head.fig);
    return new Promise((done,no)=>{calls.set(id,{done,no});worker.postMessage({id,blob,head:{top:head.top,chin:head.chin,cx:head.cx,whole:head.whole},fit:{head:fit.head,top:fit.top,aspect:fit.aspect},limit});});
  };
})();
async function bustThumbOnMain(blob,head,frame,limit) {
  let bitmap=null;
  try{
    bitmap=await createImageBitmap(blob);
    const box=bustBox(head,bitmap.width,bitmap.height,frame),outH=Math.max(1,Math.round(Math.min(limit,box.h))),outW=Math.max(1,Math.round(outH*box.aspect));
    const canvas=document.createElement('canvas');canvas.width=outW;canvas.height=outH;const g=canvas.getContext('2d');g.imageSmoothingQuality='high';
    g.drawImage(bitmap,box.x,box.y,box.w,box.h,0,0,outW,outH);
    return await new Promise((done,no)=>canvas.toBlob(b=>b?done(b):no(new Error('thumbnail failed')),'image/webp',0.9));
  }finally{bitmap?.close?.();}
}
function bustThumb(key,url,head,frame,limit) {
  const hit=bustThumbs.get(key);if(hit){bustThumbs.delete(key);bustThumbs.set(key,hit);return hit.promise;}
  const entry={url:null};
  entry.promise=new Promise((ok,fail)=>{const run=async()=>{bustThumbActive++;
    try{
      const source=await (await fetch(url)).blob(),offThread=bustThumbOffThread(source,head,frame,limit);
      // A worker that cannot start (CSP, missing API) falls back for this and every later tile.
      const blob=offThread?await offThread.catch(()=>bustThumbOnMain(source,head,frame,limit)):await bustThumbOnMain(source,head,frame,limit);
      entry.url=URL.createObjectURL(blob);ok(entry.url);
    }catch(error){fail(error);}
    finally{bustThumbActive--;bustThumbWait.shift()?.();}};
    if(bustThumbActive<BUST_THUMB.jobs)run();else bustThumbWait.push(run);});
  entry.promise.catch(()=>{if(bustThumbs.get(key)===entry)bustThumbs.delete(key);});
  bustThumbs.set(key,entry);
  for(const [k,v] of bustThumbs){if(bustThumbs.size<=BUST_THUMB.limit)break;if(v.url){bustThumbs.delete(k);URL.revokeObjectURL(v.url);}}
  return entry.promise;
}
function useBustThumb(key,url,head,frame,limit) {
  const [state,setState]=React.useState(null),supported=bustThumbsSupported();
  React.useEffect(()=>{if(!supported||!key||!url||peekBustThumb(key))return;let live=true;
    bustThumb(key,url,head,frame,limit).then(thumb=>{if(live)setState({key,url:thumb});},()=>{if(live)setState({key,failed:true});});return()=>{live=false;};},[key,url]);
  const mine=state?.key===key?state:null;
  return {supported,url:peekBustThumb(key)||mine?.url||null,failed:!!mine?.failed};
}
// The picture's own size is read when it loads (no manifest size needed); until then the reserved box shows the spinner.
// Explicit whole-art framing is independent of height: tall non-humans need not have a human face crop.
function thumbnailHead(bust,figure) {
  const F=FIGURE_FIT,head=bust.head,cm=figure?.heightCm;
  const whole=figure?.extensions?.['dsh.thumbnail']?.framing==='whole'||figure?.extensions?.['dsh.height']?.heightSource==='none'||cm>0&&cm<=F.smallCm||bust.sure&&head.fig>0&&(head.chin-head.top)/head.fig>=F.chibiHead;
  return whole?{...head,whole:true}:head;
}
function BustArt({binding,packId,bust,figure,frame=OUTFIT_BUST}) {
  bust={...bust,head:thumbnailHead(bust,figure)};
  const {probe,limit}=useBustLimit(frame),key=bustThumbKey(bust,frame,limit),cached=!!peekBustThumb(key),wait=!limit||cached;
  // A thumbnail already made needs no lease of the full picture.
  const {url,failed,broken}=useStillPicture(binding,packId,wait?null:bust.hash,limit?bustSource(bust,frame,limit)||false:false),thumb=useBustThumb(key,url,bust.head,frame,limit);
  const [size,setSize]=React.useState(null),ready=!!url&&size?.url===url,mark=h('span',{key:'probe',ref:probe,hidden:true});
  if(thumb.supported&&!thumb.failed&&(thumb.url||!failed))return h(React.Fragment,null,!thumb.url&&h(Spinner,{key,fill:true}),
    thumb.url&&h(RevealImg,{src:thumb.url,alt:'',draggable:false,decoding:'async',className:'ap-bust-thumb'}),mark);
  if(failed)return h(React.Fragment,null,h('span',{className:'ap-art-missing',role:'img','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.752d3927") ?? "图片未能载入"),title:(globalThis.__dshTavernT?.("assetPackFigureUi.752d3927") ?? "图片未能载入")}),mark);
  return h(React.Fragment,null,!ready&&h(Spinner,{key:bust.hash,fill:true}),url&&h(RevealImg,{src:url,alt:'',draggable:false,style:ready?bustStyle(bust.head,size.w,size.h,frame):{visibility:'hidden'},
    onError:broken,onLoad:e=>{const img=e.currentTarget;setSize({url,w:img.naturalWidth,h:img.naturalHeight});}}),mark);
}
// One cast face: the opening outfit's calm picture framed by CAST_FACE when its head is known (calibrated or the author's
// crop); otherwise the figure's avatar (an uploaded avatar is already framed), else the silhouette.
function castFaceBust(figure,sprites) {
  if(!figure?.enabled)return null;
  const outfit=figure.outfits?.find(o=>o.enabled),bust=outfit&&outfitHead(outfit,sprites?.[outfit.sprite?.manifestKey]);
  return bust?.sure?bust:null;
}
// avatars, static sprites and Live2D are separate assets. The r5 Live2D-snapshot face
// (for a Live2D-only figure without an avatar) is gone: missing art gets made, not faked — such a figure shows the
// silhouette, and its editor shows the empty slots with their upload badge.
// Whether a figure has a picture for its face (pack rows only stack real faces).
const figureHasFace=(pack,figure)=>!!(castFaceBust(figure,pack?.sprites)||figureAvatar(figure,pack?.sprites));
function FigureCastFace({binding,packId,figure,sprites,avatar,label,className='ap-avatar',frame='cast'}) {
  const bust=frame==='cast'?castFaceBust(figure,sprites):null;
  if(bust)return h('span',{className:className+' ap-head-art'},h(BustArt,{binding,packId,bust,figure,frame:CAST_FACE}));
  if(avatar)return h(Thumb,{binding,packId,...avatar,label,className});
  return h(Silhouette,{figure:figure||{},className,empty:true});
}
// the figure's other names (data: `aliases`). Each one does both jobs (a
// line signed with it is this figure; the text mentioning it calls the figure in), so the separate figure 触发词 list was
// the same concept twice. Chips with an inline dashed ＋; a single character is a valid name (惠), up to 32 names.
// labelled 「触发词」 like every other recall word list — figure-recall's
// green trigger is the name plus these words, and the identity resolver maps the same words to this figure.
const ALIAS_HELP=(globalThis.__dshTavernT?.("assetPackFigureUi.a9979d5f") ?? "人物的名字始终是触发词；这里添加其他叫法或昵称，正文提到其中任何一个都会带上这个人物，正文和台词署名里的这些叫法也会被认作这个人物。");
const splitAliases=value=>[...new Set(String(value||'').split(/[,，、\n]/).map(word=>word.trim()).filter(Boolean))];
// a lowercase code (「dafeiyu」, 「c8」, 「homura_long」) is an old actor key a migration
// kept as an alias so earlier chats still resolve; it is not a name a person reads, so the list does not show it (it stays
// in the data, untouched, like an outfit's key-like trigger words), and a typed one asks for the readable form instead.
const aliasHidden=word=>/^[a-z][a-z0-9_]*$/.test(String(word));
function aliasProblem(words) {
  if(words.length>32)return (globalThis.__dshTavernT?.("assetPackFigureUi.4a4c0be7") ?? "触发词最多 32 个");
  const code=words.find(aliasHidden);
  if(code)return (globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.6d78b7d7", { p0: code, p1: code[0].toUpperCase()+code.slice(1) }) : (`「${code}」像内部代号，请写成人物的叫法，如 ${code[0].toUpperCase()+code.slice(1)}`));
  const bad=words.find(word=>[...word].length>40);
  return bad?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.3414401e", { p0: bad }) : (`「${bad}」超过 40 字`)):'';
}
const figureNames=figure=>(figure.aliases||[]).filter(word=>!aliasHidden(word));
// A word typed into a chips field that is already in it adds nothing; say so (InlineChips keeps the typed text as it split it).
function repeatCheck(shown,split,validate) {
  let typed=[];
  return {split:text=>(typed=split(text)),validate:words=>typed.length&&typed.every(w=>shown.includes(w))?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.cc19bbb0", { p0: typed.join('、') }) : (`「${typed.join('、')}」已经有了`)):validate(words)};
}
// An edit leaves out the words the figure's other names already find (patchFigure's coveredAliases): say which, and by what.
const coveredText=rows=>rows.map(({word,by,same})=>same?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.0cf3d53f", { p0: word, p1: by }) : (`「${word}」和「${by}」是同一个词，已经有了`)):(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.3fea78fa", { p0: word, p1: by }) : (`「${word}」已包含「${by}」，正文里出现它时本来就会命中，没有另存`))).join('；');
// Hidden actor names remain identities; normalization happens once at the service write boundary.
function namesPatch(figure,names) {
  const old=figure.aliases||[];
  return {aliases:[...new Set([...old.filter(w=>aliasHidden(w)||names.includes(w)),...names.filter(w=>!old.includes(w))])]};
}
const OUTFIT_LAMPS={constant:(globalThis.__dshTavernT?.("common.7fdf373b") ?? "蓝灯"),keyword:(globalThis.__dshTavernT?.("common.5ca79cca") ?? "绿灯"),off:(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")};
const outfitLamp=outfit=>outfit.enabled===false?'off':outfit.recall?.mode==='constant'?'constant':'keyword';
// The glyph is drawn in the image colour: keep 3:1 on its tile (lightness only; the stored colour is unchanged).
function Silhouette({figure,className='',empty}) {
  const ref=React.useRef(null),color=figureColor(figure);
  useFigureTextContrast(React,ref,true,color);
  return h('span',{ref,className:'ap-figure-silhouette '+className,'data-empty':empty||undefined,'data-figure-ink':'3',style:{'--figure-color':color}},h(Glyph,{name:'figures'}));
}
// one missing-slot language for the three views and the large preview — an empty
// tile, a dashed ring in the theme accent (figure quick fixes: no per-差分 colour) and a ✦; no person icon, no label. `mark`: the ✦ is drawn here (a tile whose ✦
// is its own button lays that button over the same spot instead). Upload is the preview card's ⤒, never a per-tile badge.
function SlotMissing({className='',mark=true,style,children}) {
  return h('span',{className:('ap-slot-missing '+className).trim(),style},children||(mark?h(Glyph,{name:'spark'}):null));
}
// the 差分 an outfit offers — one list for Live2D, 立绘 and 头像: the built-ins plus the figure's
// custom 差分 this outfit owns (its 立绘 manifest has them). Same rule as figureOutfitEmotionRows (dsh-asset-library), which
// the director offers; the 头像 view used to list every custom 差分 of the figure (铁盆: 14 vs 11).
// no standard set any more — the grid lists exactly the 差分 the outfit declares,
// in its declared order: its 立绘 manifest's emotions, then (a Live2D model) its resting 平和 and mapped expressions, then
// its avatar files; each once. A declared 差分 without media for the view on show is a dashed ✦ tile. Names come from the
// figure's one resolver (figureEditorEmotions: the shared names for the built-in keys, the figure's own for the rest).
function outfitEmotionRows(figure,outfit,manifest) {
  if(!outfit)return [];
  return figureEditorEmotions(figure);
}
// an empty slot carries a small upload badge on its bottom-right corner;
// picking a file opens the framer (crop / zoom) before the upload. A label around a hidden file input, so it stays a
// keyboard stop of its own next to the slot's button.
function SlotUpload({label,disabled,onFile}) {
  return h('label',{className:'ap-slot-upload','data-disabled':disabled||undefined,title:label},h(Glyph,{name:'upload'}),
    h('input',{type:'file',accept:IMAGE_ACCEPT,'aria-label':label,disabled,onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)onFile(file);}}));
}
// each outfit's 触发策略 is the lamp dot on its tile's top-right corner: 蓝灯 /
// 绿灯 / 关闭; 关闭 greys the tile and the dot. the dot is the one
// LampMenu (asset-pack-entry-ui.js; was its own copy, OutfitLamp) — same button, menu and names.
function OutfitLamp({outfit,onChange}) {
  return h(LampMenu,{mode:outfitLamp(outfit),label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.9fdc1acb", { p0: outfit.label }) : ('服装「'+outfit.label+'」的灯')),anchorClassName:'ap-outfit-lamp-anchor',className:'ap-cast-lamp ap-outfit-lamp-button',onChange});
}
// the selection mark of a tile in a grid's delete mode — the house round check
// (.ap-check-mark, the 素材包 「导出」 / 素材库 selection's), on the tile's top-left corner.
function TileCheck({checked}) { return h('span',{className:'ap-check-mark ap-tile-check','aria-hidden':true},checked&&h(Glyph,{name:'check'})); }
// a tile is only its picture, name and lamp dot — its fields live in the
// selected outfit's block under the grid. Figure select: no 「默认」 badge (the opening outfit is chosen in
// 舞台设置 › 开场; the data rule — first enabled outfit — is unchanged); in the grid's delete mode (`picking`) the tile is a
// checkbox with the round check, its lamp a plain dot. Memoised: switching outfits re-renders the two tiles whose selection
// changed, not all of them (the callbacks are stable, keyed by the outfit).
// `menuFor(key, close)`: the tile's own menu (useContextMenu: right click, Shift+F10, a long press; opening it selects the
// outfit, the way a 差分 tile's does) — none in the delete mode.
const FigureOutfitTile=(React.memo||(c=>c))(function FigureOutfitTile({binding,pack,figure,outfit,selected,picking=false,checked=false,onSelect,onFlip,upload,onLamp,menuFor=null}) {
  outfit=figureOutfitView(figure,outfit);
  const tileMenu=useContextMenu({label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: outfit.label }) : (outfit.label+' 操作')),content:!picking&&menuFor?close=>menuFor(outfit.key,close):null,onMenu:()=>onSelect(outfit.key)});
  const packId=pack.manifest.id,manifest=pack.sprites?.[outfit.sprite?.manifestKey],bust=outfitHead(outfit,manifest);
  const face=!bust&&!outfit.live2d?selectPackAvatar({outfit,manifest,emotion:outfit.defaultEmotion}):null;
  const identity=live2dIdentity(pack,outfit),ref=React.useRef(null);
  if(ref.current?.identity!==identity)ref.current={identity,source:outfit.live2d&&!bust?live2dSource({binding},{ref:{packId},outfit,pack}):null};
  const expression=live2dExpression(outfit.live2d?.emotionMap?.[outfit.defaultEmotion]),shots=useLive2dShots(ref.current.source,ref.current.source?[expression]:[],'bust'),url=shots.shots?.[expression];
  const art=bust?h(BustArt,{binding,packId,bust,figure}):face?h(Thumb,{binding,packId,hash:face.hash,crop:face.crop,label:outfit.label,className:'ap-outfit-face-art'}):
    url?h(RevealImg,{src:url,alt:'',draggable:false,className:'is-snapshot'}):ref.current.source&&shots.status==='loading'?h(Spinner,{key:identity,fill:true}):h(Silhouette,{figure});
  const lamp=outfitLamp(outfit),empty=!outfit.sprite&&!outfit.live2d&&!outfit.spine&&!face;
  return h('span',{className:'ap-outfit-cell','data-selected':!picking&&selected||undefined,...tileMenu.target},
    tileMenu.layer,
    h('button',{type:'button',role:picking?'checkbox':'radio','aria-checked':picking?checked:selected,className:'ap-outfit-face','aria-keyshortcuts':tileMenu.trigger['aria-keyshortcuts'],'data-disabled':!outfit.enabled||undefined,title:outfit.label+' · '+OUTFIT_LAMPS[lamp],onClick:()=>picking?onFlip(outfit.key):onSelect(outfit.key)},
      // r5: one tile language with the 差分 faces — same corner radius, ring and selected ring.
      h('span',{className:'ap-outfit-art','data-kind':bust?'bust':face?'face':url?'live2d':'none'},art,
        picking&&h(TileCheck,{checked}),
        (picking||!onLamp)&&h('span',{className:'ap-outfit-lamp','data-mode':lamp,'aria-hidden':true})),
      h('span',{className:'ap-outfit-name'},outfit.label)),
    !picking&&onLamp&&h(OutfitLamp,{outfit,onChange:mode=>onLamp(outfit.key,mode)}),
    !picking&&empty&&upload&&h('span',{className:'ap-slot-anchor'},h(SlotUpload,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.9b5ec8b0", { p0: outfit.label }) : ('上传「'+outfit.label+'」的立绘')),disabled:upload.disabled,onFile:file=>upload.pick(outfit,file)})));
});
// One labelled property: label above the control on desktop, a label column on the phone (CSS only).
function Prop({label,className,children,...rest}) {
  return h('div',{className:'ap-prop'+(className?' '+className:''),...rest},h('span',{className:'ap-prop-key'},label),h('div',{className:'ap-prop-value'},children));
}
// the preview's view controls. Wheel (or pinch) zooms around the pointer,
// drag (also Shift + drag, one finger) pans, double-click / 0 / Home resets; + / - and the arrow keys work on the focused
// card. A quiet cluster of translucent discs on the card's bottom-right edge — 放大 / 缩小 / 复原 — makes it
// discoverable, and a one-line hint shows while the pointer is over the card (desktop only; CSS).
const VIEW_ZOOM={min:0.25,max:4,step:1.25},VIEW_HOME={x:0,y:0,scale:1};
const viewMoved=v=>!!v&&(Math.abs(v.scale-1)>0.001||Math.abs(v.x)>0.5||Math.abs(v.y)>0.5);
// Zoom to `next` keeping the point `p` (offset from the box centre, px) where it is.
function zoomView(v,next,p={x:0,y:0},{min=VIEW_ZOOM.min,max=VIEW_ZOOM.max}={}) {
  const s=Math.min(max,Math.max(min,next)),k=s/v.scale;
  return {scale:s,x:p.x-(p.x-v.x)*k,y:p.y-(p.y-v.y)*k};
}
function ViewTools({view,min=VIEW_ZOOM.min,max=VIEW_ZOOM.max,onZoom,onReset,hint}) {
  const tool=(icon,label,title,disabled,onClick)=>h('button',{type:'button',className:'ap-view-tool','aria-label':label,title,disabled,onClick},h(Glyph,{name:icon}));
  return h(React.Fragment,null,
    hint&&h('span',{className:'ap-view-hint','aria-hidden':true},hint),
    h('div',{className:'ap-view-tools',role:'toolbar','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.77a5ba5f") ?? "预览视图")},
      tool('plus',(globalThis.__dshTavernT?.("assetPackFigureUi.d7f48a05") ?? "放大"),(globalThis.__dshTavernT?.("assetPackFigureUi.d22179c8") ?? "放大（+）"),!!view&&view.scale>=max-0.001,()=>onZoom(VIEW_ZOOM.step)),
      tool('minus',(globalThis.__dshTavernT?.("assetPackFigureUi.11f8516f") ?? "缩小"),(globalThis.__dshTavernT?.("assetPackFigureUi.ba950bbe") ?? "缩小（-）"),!!view&&view.scale<=min+0.001,()=>onZoom(1/VIEW_ZOOM.step)),
      tool('fit',(globalThis.__dshTavernT?.("assetPackFigureUi.9c476cc4") ?? "复原"),(globalThis.__dshTavernT?.("assetPackFigureUi.8a663be2") ?? "复原（双击或 0 也可）"),!!view&&!viewMoved(view),onReset)));
}
function FigureStillPreview({children}) {
  const [view,setView]=React.useState(VIEW_HOME),drag=React.useRef(null),pointers=React.useRef(new Map()),root=React.useRef(null);
  const local=(x,y)=>{const r=root.current?.getBoundingClientRect?.();return r?{x:x-r.left-r.width/2,y:y-r.top-r.height/2}:{x:0,y:0};};
  // React delegates wheel passively; a local non-passive listener zooms around the pointer and keeps the page still.
  React.useEffect(()=>{const node=root.current;if(!node)return;const wheel=event=>{event.preventDefault();const p=local(event.clientX,event.clientY),d=Math.max(-120,Math.min(120,event.deltaY));setView(v=>zoomView(v,v.scale*Math.exp(-d*0.0015),p));};
    node.addEventListener('wheel',wheel,{passive:false});return()=>node.removeEventListener('wheel',wheel);},[]);
  const start=()=>{const list=[...pointers.current.values()];
    drag.current=list.length>=2?{pinch:Math.hypot(list[0].x-list[1].x,list[0].y-list[1].y)||1,mid:local((list[0].x+list[1].x)/2,(list[0].y+list[1].y)/2),view:null}:list.length?{x:list[0].x,y:list[0].y,view:null}:null;};
  const down=e=>{if(e.button>0)return;e.preventDefault();e.currentTarget.focus?.({preventScroll:true});e.currentTarget.setPointerCapture?.(e.pointerId);pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});start();};
  const move=e=>{const d=drag.current;if(!d||!pointers.current.has(e.pointerId))return;pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});const list=[...pointers.current.values()];
    setView(v=>{const base=d.view||(d.view=v);
      if(d.pinch){if(list.length<2)return v;const mid=local((list[0].x+list[1].x)/2,(list[0].y+list[1].y)/2),z=zoomView(base,base.scale*(Math.hypot(list[0].x-list[1].x,list[0].y-list[1].y)||1)/d.pinch,d.mid);return {...z,x:z.x+mid.x-d.mid.x,y:z.y+mid.y-d.mid.y};}
      return {...base,x:base.x+list[0].x-d.x,y:base.y+list[0].y-d.y};});};
  const up=e=>{pointers.current.delete(e.pointerId);start();};
  const key=e=>{const moves={ArrowLeft:[24,0],ArrowRight:[-24,0],ArrowUp:[0,24],ArrowDown:[0,-24]};
    if(moves[e.key]){e.preventDefault();setView(v=>({...v,x:v.x+moves[e.key][0],y:v.y+moves[e.key][1]}));}
    else if(e.key==='+'||e.key==='='){e.preventDefault();setView(v=>zoomView(v,v.scale*VIEW_ZOOM.step));}
    else if(e.key==='-'||e.key==='_'){e.preventDefault();setView(v=>zoomView(v,v.scale/VIEW_ZOOM.step));}
    else if(e.key==='0'||e.key==='Home'){e.preventDefault();setView(VIEW_HOME);}};
  return h(React.Fragment,null,
    h('div',{ref:root,className:'ap-still-canvas',tabIndex:0,role:'img','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.d7fc109a") ?? "立绘预览：拖动平移，滚轮或双指缩放，+ / - 缩放，方向键平移，0 复位"),'data-moved':viewMoved(view)||undefined,
      onPointerDown:down,onPointerMove:move,onPointerUp:up,onPointerCancel:up,onDoubleClick:()=>setView(VIEW_HOME),onKeyDown:key},
      h('div',{className:'ap-still-image',style:{transform:'translate('+view.x+'px,'+view.y+'px) scale('+view.scale+')'}},children)),
    h(ViewTools,{view,hint:(globalThis.__dshTavernT?.("assetPackFigureUi.8db41248") ?? "拖动平移 · 滚轮缩放 · 双击复位"),onZoom:f=>setView(v=>zoomView(v,v.scale*f)),onReset:()=>setView(VIEW_HOME)}));
}
// The Live2D preview keeps its view in the model's own loop; the cluster drives it through `viewRef` and reads it back
// through `onView` (so 放大 / 缩小 / 复原 know when they apply). the same
// gestures as the 立绘 / 头像 previews — drag pans, the wheel zooms (no 「look at the cursor」 drag).
function FigureLivePreview(props) {
  const viewRef=React.useRef(null),[view,setView]=React.useState(VIEW_HOME);
  return h(React.Fragment,null,h(live2dKit.Preview,{...props,viewRef,onView:v=>setView({scale:v.zoom,x:v.x,y:v.y})}),
    h(ViewTools,{view,min:0.5,hint:(globalThis.__dshTavernT?.("assetPackFigureUi.8db41248") ?? "拖动平移 · 滚轮缩放 · 双击复位"),onZoom:f=>viewRef.current?.zoom(f),onReset:()=>viewRef.current?.reset()}));
}
// 基础设定 is one InlineGrid of InlineField rows (inline-field.js):
// 身高 120 cm · 形象色 ● · 声音 大肥鱼（萌宝）› · 触发词 [chips] ＋ — label and value on one line, the value edited in place.
// 默认外观 left this grid: it is set from the 差分 header's ⋯ of the view on show (FigureViewMenu, same figure.appearance).
// the short values (身高 · 形象色) share one row and
// 触发词 (any length) takes the whole width under them; labels sit in the editor's one label column (theme.css 基础设定).
const FIGURE_DESCRIPTION_MAX=1000;
function FigureBasics({figure,write}) {
  const automatic=figure.autoColor??FIGURE_AUTO_NEUTRAL,[aliasNote,setAliasNote]=React.useState(''),names=figureNames(figure),repeat=repeatCheck(names,splitAliases,aliasProblem);
  return h(InlineGrid,{label:(globalThis.__dshTavernT?.("assetPackFigureUi.212c93c6") ?? "人物资料"),pencil:true,className:'ap-fe-basics'},
    h(InlineField,{kind:'number',label:(globalThis.__dshTavernT?.("common.3612a433") ?? "身高"),className:'ap-height',hideEmpty:true,unit:'cm',integer:false,min:1,max:400,value:figure.heightCm||null,title:(globalThis.__dshTavernT?.("assetPackFigureUi.d240d480") ?? "用于在舞台上和其他角色比较高低"),
      validate:v=>v>0&&v<=400?'':(globalThis.__dshTavernT?.("assetPackFigureUi.4aacd665") ?? "身高需为 1–400 的数字"),onCommit:v=>write(()=>({heightCm:v}))}),
    h(InlineField,{kind:'color',label:(globalThis.__dshTavernT?.("assetPackFigureUi.d09c0526") ?? "形象色"),className:'ap-color',auto:automatic,value:figure.imageColor||'',onCommit:v=>write(()=>({imageColor:v||null}))}),
    h(InlineField,{kind:'chips',label:(globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"),controlLabel:(globalThis.__dshTavernT?.("common.24ad4b30") ?? "人物触发词"),className:'is-aliases',wide:true,help:h(Help,{text:ALIAS_HELP,label:(globalThis.__dshTavernT?.("assetPackFigureUi.02d65a1c") ?? "人物触发词 说明")}),value:names,split:repeat.split,validate:repeat.validate,error:aliasNote,
      onCommit:names=>{setAliasNote('');return write(f=>namesPatch(f,names),setAliasNote).then(result=>{if(result?.coveredAliases?.length)setAliasNote(coveredText(result.coveredAliases));});}}),
    // 使用情景 (figure.guidance, owner 11-08) — a 「＋ 使用情景」 chip while empty (owner 12-20), else text with ✎: the line the story model reads for this figure in
    // <speaker_roster> (card-stage.js → dialogue-bubbles.js) and the background judge's text for it. A paragraph under 触发词;
    // line breaks kept (Shift+Enter), Enter / blur saves, Esc reverts; empty removes the field. The pack validates it (string ≤ 1000) on write.
    h(InlineField,{kind:'text',multiline:true,lines:true,count:true,maxLength:FIGURE_DESCRIPTION_MAX,label:(globalThis.__dshTavernT?.("common.d138b18c") ?? "使用情景"),controlLabel:(globalThis.__dshTavernT?.("assetPackFigureUi.f43d4276") ?? "人物使用情景"),className:'is-description is-guidance',wide:true,hideEmpty:true,
      help:h(Help,{text:(globalThis.__dshTavernT?.("assetPackFigureUi.9863376c") ?? "正文 AI 在说话人名单里看到的这个人物，也用来判断这一幕要不要让她/他出场"),label:(globalThis.__dshTavernT?.("assetPackFigureUi.434a6931") ?? "人物使用情景 说明")}),placeholder:(globalThis.__dshTavernT?.("assetPackFigureUi.af67f1af") ?? "这个人是谁、什么时候出场"),value:figure.guidance||'',
      validate:v=>v.length<=FIGURE_DESCRIPTION_MAX?'':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.0525b1bd", { p0: FIGURE_DESCRIPTION_MAX }) : ('使用情景最多 '+FIGURE_DESCRIPTION_MAX+' 字')),onCommit:v=>write(()=>({guidance:v||null}))}),
    // figure.description (人物介绍) is now only what 生成形象 draws from.
    h(InlineField,{kind:'text',multiline:true,lines:true,count:true,maxLength:FIGURE_DESCRIPTION_MAX,label:(globalThis.__dshTavernT?.("common.3ff6ed09") ?? "人物介绍"),className:'is-description',wide:true,hideEmpty:true,
      help:h(Help,{text:(globalThis.__dshTavernT?.("assetPackFigureUi.6062be7e") ?? "生成形象时参考的人物介绍"),label:(globalThis.__dshTavernT?.("assetPackFigureUi.4d47272b") ?? "人物介绍 说明")}),value:figure.description||'',
      validate:v=>v.length<=FIGURE_DESCRIPTION_MAX?'':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.a77dde55", { p0: FIGURE_DESCRIPTION_MAX }) : ('人物介绍最多 '+FIGURE_DESCRIPTION_MAX+' 字')),onCommit:v=>write(()=>({description:v||null}))}),
    // the owner's 备注 (`remark`, never sent) under 人物介绍; patchFigure merges top-level keys.
    remarkField({value:figure.remark,controlLabel:(globalThis.__dshTavernT?.("assetPackFigureUi.bef87bef") ?? "人物备注"),className:'is-remark',wide:true,onCommit:v=>write(()=>({remark:v}))}));
}
// the 声音 property and its voice page live in asset-pack-voice-ui.js.
// Live2D expression / motion names of a bundle, read once from its model3.json (null while unknown or unavailable).
const live2dNameCache=new Map();
function useLive2dNames(binding,packId,bundleKey) {
  const key=packId+'/'+bundleKey,[names,setNames]=React.useState(()=>live2dNameCache.get(key)||null);
  React.useEffect(()=>{
    const svc=binding.service;if(!bundleKey||live2dNameCache.has(key)||typeof fetch!=='function'||typeof svc?.leaseBundle!=='function'){setNames(live2dNameCache.get(key)||null);return;}
    let live=true,lease=null;
    (async()=>{lease=await svc.leaseBundle({packId,bundleKey});const doc=await (await fetch(lease.url)).json(),refs=doc?.FileReferences||{};
      const value={expressions:(refs.Expressions||[]).map(e=>e?.Name).filter(n=>typeof n==='string'),motions:Object.keys(refs.Motions||{})};live2dNameCache.set(key,value);if(live)setNames(value);})()
      .catch(()=>{}).finally(()=>{if(lease)svc.releaseLease?.(lease.ticket);});
    return()=>{live=false;};
  },[binding,key]);
  return names;
}
// ---------- 三种素材 (v3.1, UI comment 2) ----------
// Every outfit has three separate assets — Live2D, 立绘 (static sprite), 头像 (dialogue avatar) — and each has a variant per
// emotion of the figure's one emotion list (outfit.live2d.emotionMap, outfit.sprite.emotionMap + states, outfit.avatars).
// The 差分 header picks which asset the roster, the open emotion and the preview show. No asset stands in for another.
// the switch is 模型 / 立绘 / 头像. 模型 is the outfit's one model — Live2D, else
// Spine — so the view on show (`kind`) stays 'live2d' / 'spine' / 'sprite' / 'avatar'.
const ASSET_KINDS=[['model',(globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型")],['sprite',(globalThis.__dshTavernT?.("assetPackFigureUi.3ba83ed2") ?? "立绘")],['avatar',(globalThis.__dshTavernT?.("assetPackFigureUi.4ceeeb31") ?? "头像")]];
const isModelKind=k=>k==='live2d'||k==='spine';
const outfitModelKind=outfit=>outfit?.spine&&!outfit.live2d?'spine':'live2d';
// a figure-level list (声音 per 差分) — every 差分 any of its outfits declares, first seen first.
function figureDeclaredRows(figure,pack) {
  const seen=new Map();
  for(const o of figure.outfits||[])for(const r of outfitEmotionRows(figure,o,pack.sprites?.[o.sprite?.manifestKey]))if(!seen.has(r.id))seen.set(r.id,r);
  return [...seen.values()];
}
function outfitHasAsset(outfit,kind) {
  if(!outfit)return false;
  // 头像 means avatar files — a 立绘 crop is not an avatar (owner: missing is missing).
  return kind==='model'?!!outfit.live2d||!!outfit.spine:kind==='live2d'?!!outfit.live2d:kind==='spine'?!!outfit.spine:kind==='sprite'?!!outfit.sprite:Object.keys(outfit.avatars||{}).length>0;
}
const defaultAssetKind=outfit=>outfit?.live2d?'live2d':outfit?.spine?'spine':outfit?.sprite?'sprite':Object.keys(outfit?.avatars||{}).length?'avatar':'sprite';
// Whether this emotion has its own variant of the asset (else the runtime shows 平和, and the slot is empty).
function emotionMapped(kind,outfit,manifest,id) {
  if(!outfit)return false;
  if(kind==='live2d')return !!outfit.live2d&&(id===outfit.defaultEmotion||!!outfit.live2d.emotionMap?.[id]);
  if(kind==='spine')return !!outfit.spine&&(id===outfit.defaultEmotion||!!outfit.spine.emotionMap?.[id]);
  if(kind==='sprite')return !!outfit.sprite&&!!emotionState(outfit,manifest,id);
  // the editor's 头像 view shows avatar files only; without one the slot is the
  // dashed ✦ (the runtime's 立绘-crop fallback, pack-avatar.cjs selectPackAvatar, is not shown here as if it were an avatar).
  return !!outfit.avatars?.[outfitImageId(outfit,id)];
}
// the one Segmented (roving Tab, ←→ Home End choose).
function AssetKindSwitch({kind,outfit,onChange}) {
  return h(Segmented,{className:'ap-asset-kinds',label:(globalThis.__dshTavernT?.("assetPackFigureUi.fd30cc86") ?? "素材种类"),value:isModelKind(kind)?'model':kind,onChange,options:ASSET_KINDS.map(([k,label])=>{const has=outfitHasAsset(outfit,k);
    return [k,label,false,has?label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.e0781535", { p0: label }) : (label+'：这套服装还没有')),{'data-empty':!has||undefined}];})});
}
// a 差分 whose 立绘 talks / blinks (parts, mouth frames, blink patches, a
// talk frame — !spriteSlotTakesStill) is a 「动态立绘」 to the user. A single picture cannot replace it without dropping its
// mouth and eyes: 重画… / 替换为本地图片… ask first and delete it on the way (askReplace, variant-menu). LAYERED_TIP is the
// reason left on the few gates that cannot take that way (a generated batch, a retry).
const LAYERED_TIP=(globalThis.__dshTavernT?.("assetPackFigureUi.8343aea9") ?? "动态立绘不能直接换成单张图");
// One emotion's variant of the selected asset for the selected outfit. Uploads always go into this figure's own pack and
// pass through the framer first (`pick`).
function EmotionMedia({kind,binding,pack,figure,outfit,manifest,row,writeOutfit,upload,pick,layered=false,onCrop,onGen,close=()=>{}}) {
  const packId=pack.manifest.id,names=useLive2dNames(binding,packId,kind==='live2d'?outfit.live2d?.bundleKey:null);
  const live=outfit.live2d?.emotionMap?.[row.id];
  const setLive=(field,value)=>writeOutfit(o=>{const map={...(o.live2d.emotionMap||{})},entry=typeof map[row.id]==='string'?{expression:map[row.id]}:{...map[row.id]};if(value)entry[field]=value;else delete entry[field];if(Object.keys(entry).length)map[row.id]=entry;else delete map[row.id];return {...o,live2d:{...o.live2d,emotionMap:map}};});
  // no 「用平和」 / 「模型原样」 / 「自动」 chip. An emotion without its own choice
  // simply falls back to 平和 (平和 itself to the model / sprite default); clicking the selected choice again clears it
  // (the 差分 ? tooltip says so; the selected choice's tooltip repeats it).
  const UNSET=(globalThis.__dshTavernT?.("assetPackFigureUi.e31216f9") ?? "再点一次取消（取消后")+(row.id===outfit.defaultEmotion?(globalThis.__dshTavernT?.("assetPackFigureUi.e401a052") ?? "用默认"):(globalThis.__dshTavernT?.("assetPackFigureUi.3a46ece1") ?? "显示首个差分"))+'）';
  const choice=(on,label,onClick,key)=>h('button',{key:key||label,type:'button',role:'menuitemradio','aria-checked':on,className:'ap-map-choice',title:on?UNSET:undefined,onClick},label);
  // every media setting is an inline 「label value」 row under 使用情景
  // (InlineRow, the same label column), the choices wrapping in the value column.
  if(kind==='live2d')return outfit.live2d?h('div',{className:'ap-map-panel',role:'group','aria-label':'Live2D'},
    ['expression','motion'].map(field=>{const list=names?.[field==='expression'?'expressions':'motions'],value=field==='expression'?live2dExpression(live):live2dMotion(live);
      // 开场动作, the import sheet's name for the one-shot motion.
      return h(InlineRow,{key:field,label:field==='expression'?(globalThis.__dshTavernT?.("common.fecd6640") ?? "表情"):(globalThis.__dshTavernT?.("common.a381e894") ?? "开场动作"),className:'ap-map-prop'},
        list?h('div',{className:'ap-map-choices',role:'group','aria-label':row.label+(field==='expression'?(globalThis.__dshTavernT?.("common.fecd6640") ?? "表情"):(globalThis.__dshTavernT?.("common.a381e894") ?? "开场动作"))},list.map(n=>choice(value===n,n,()=>setLive(field,value===n?'':n),n))):
          h(CommitInput,{'aria-label':row.label+(field==='expression'?(globalThis.__dshTavernT?.("common.fecd6640") ?? "表情"):(globalThis.__dshTavernT?.("common.a381e894") ?? "开场动作")),value,maxLength:160,onCommit:v=>setLive(field,v.trim())}));})):null;
  if(kind==='spine')return outfit.spine?h(SpineEmotionMap,{binding,pack,outfit,row,writeOutfit}):null;
  // the roster already owns this emotion's picture and upload/generate actions.
  if(kind==='sprite')return null;
  // the 头像's upload / crop / ✦ / delete are its tile's menu — no separate 对白头像 row here.
  return null;
}
// the asset actions of the preview card — quiet translucent discs on its
// top-right edge, the zoom cluster's language (the mood chip keeps the top-left). Each action: {icon, label, onClick}
// or {icon, label, file: {folder?, onFiles}} (a disc that opens a hidden file input beside it, out of the tab order).
// `blocked`: shown but unavailable (aria-disabled, so it keeps its tooltip and stays reachable), the reason as tooltip.
function PreviewFileTool({action,disabled}) {
  const input=React.useRef(null),onFiles=files=>{if(files.length)action.file.onFiles(files);};
  return h(React.Fragment,null,h('button',{type:'button',className:'ap-view-tool','aria-label':action.label,title:action.label,disabled,onClick:()=>input.current?.click?.()},h(Glyph,{name:action.icon})),
    h('input',{ref:input,type:'file',tabIndex:-1,'aria-hidden':true,'data-for':action.label,disabled,...(action.file.folder?{multiple:true,webkitdirectory:''}:{accept:IMAGE_ACCEPT}),
      onChange:e=>{const files=[...(e.target.files||[])];e.target.value='';onFiles(action.file.folder?files:files.slice(0,1));}}));
}
function PreviewActions({actions,disabled}) {
  // a blocked action that knows how to explain itself (the gated ✦) leaves one ⚠ line
  // on the card when clicked; `genState` marks a request in flight / waiting / failed on the ✦ itself.
  const [note,say]=useGenNote();
  if(!actions.length)return null;
  const marks=a=>a.genState==='candidate'?h('span',{className:'ap-gen-dot','aria-hidden':true}):a.genState==='failed'?h('span',{className:'ap-gen-flag','aria-hidden':true},h(Glyph,{name:'warning'})):null;
  return h(React.Fragment,null,h('div',{className:'ap-preview-actions',role:'toolbar','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.c874a140") ?? "素材操作")},actions.map(a=>a.blocked?
    h('button',{key:a.label,type:'button',className:'ap-view-tool','aria-label':a.label,'aria-disabled':true,title:a.blocked,onClick:e=>{e.preventDefault();if(a.explain)say(a.blocked);}},h(Glyph,{name:a.icon})):
    a.file?h(PreviewFileTool,{key:a.label,action:a,disabled}):
    h('button',{key:a.label,type:'button',className:'ap-view-tool','aria-label':a.label,title:a.title||a.label,disabled,'data-gen-state':a.genState,onClick:()=>{say('');a.onClick();}},
      a.genState==='running'?h(Spinner,{key:'gen',fill:true}):h(Glyph,{name:a.icon}),marks(a)))),
    h(GenGateNote,{text:note,className:'is-card'}));
}
// the 差分 header's ⋯ holds only what the preview card does not — 「设为默认外观」
// for the view on show (checked when it already is the figure's default, figure.appearance; Live2D when unset) and the
// view's batch requests (tile menus: per-差分 actions are on the tiles). One ⋯ in all three views, so the header row never changes shape.
// Named apart from the pack modal's 「更多」 KindMenu: both are declared in the same factory scope, and in r5 this one
// (declared later) replaced it, so opening 「更多」 rendered it without `actions` (「actions is not iterable」).
// only what concerns the whole view or the 差分 list — the picked 差分's own
// picture is its tile's menu (no 「清除上传的头像」 here); destructive items are red (no separator above them, owner 12-20) and name what they delete.
function FigureViewMenu({kind,isDefault,onDefault,extras=[],disabled}) {
  const view={live2d:'Live2D',spine:'Spine',sprite:(globalThis.__dshTavernT?.("assetPackFigureUi.3ba83ed2") ?? "立绘"),avatar:(globalThis.__dshTavernT?.("assetPackFigureUi.4ceeeb31") ?? "头像")}[kind],name=(isModelKind(kind)?(globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型"):view)+(globalThis.__dshTavernT?.("common.eddbcfbd") ?? " 操作");
  return h(Popover,{label:name,className:'ap-kind-menu-anchor',trigger:({toggle,open})=>h(IconButton,{icon:'more',label:name,'aria-expanded':open,disabled,onClick:toggle}),
    content:close=>h(React.Fragment,null,
      h('button',{type:'button',role:'menuitemradio','aria-checked':isDefault,className:'ap-menu-item ap-default-look',title:isDefault?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.3f2f5d1a", { p0: view }) : ('舞台上默认用「'+view+'」显示这个人物')):(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.a57148ca", { p0: view }) : ('舞台上默认改用「'+view+'」显示这个人物（缺少时依次退到立绘、头像）')),
          onClick:()=>{close();if(!isDefault)onDefault();}},h('span',null,(globalThis.__dshTavernT?.("assetPackFigureUi.d53171b0") ?? "设为默认外观")),isDefault&&h('span',{className:'ap-state-check'},h(Glyph,{name:'check'}))),
      // (variable bindings ui follow-up) an extra that does not apply right now stays listed, disabled, its reason as tooltip.
      extras.map(a=>a.blocked?h(MenuItem,{key:a.label,disabled:true,danger:a.danger,title:a.blocked},h(Glyph,{name:a.icon}),h('span',null,a.menu||a.label)):
        h(MenuItem,{key:a.label,danger:a.danger,title:a.title,onClick:()=>{close();a.onClick();}},h(Glyph,{name:a.icon}),h('span',null,a.menu||a.label))))});
}
// ---------- 调整图片 (v3.1, UI comment 8) ----------
// The framer between picking a file and uploading it: an avatar frame is square, a sprite frame keeps the picture's own
// ratio (zooming in trims it), `aspect` (width / height) fixes another shape (a card cover is 3:4, its shape in the library).
// Drag anywhere on the stage to move; wheel, pinch, the zoom slider, ± or the keyboard (arrows, + / -, 0) to zoom 100–400%;
// Enter uses the frame (on 取消 it cancels), Esc cancels (the Modal). The picture outside the frame shows faded around it. The
// crop is a fraction of the largest frame-shaped region (`x`, `y` in −1…1 across the slack), so it never depends on the
// frame's on-screen size. Unchanged → the original file is uploaded as is; otherwise a canvas re-encodes the region at its
// own pixels, never enlarged (WebP keeps transparency; avatars at most 1024 px, `limit` caps the longer side otherwise).
const FRAME_MAX_ZOOM=4;
// `start` ({x, y, w, h} fractions of the picture) opens on that region — 「从立绘裁切…」
// starts on the 立绘's head crop (spriteCropFor) instead of the whole picture.
function ImageFramer({file,square,aspect=0,limit=square?1024:0,start=null,onCancel,onDone}) {
  const [url,setUrl]=React.useState(null),[size,setSize]=React.useState(null),[view,setView]=React.useState({s:1,x:0,y:0}),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
  const stageRef=React.useRef(null),frameRef=React.useRef(null),imgRef=React.useRef(null),drag=React.useRef(null),pointers=React.useRef(new Map());
  React.useEffect(()=>{let u=null;try{u=URL.createObjectURL(file);}catch(_){setError((globalThis.__dshTavernT?.("assetPackFigureUi.a338bfb6") ?? "无法读取这张图片"));return;}setUrl(u);return()=>URL.revokeObjectURL?.(u);},[file]);
  const W=size?.w,H=size?.h,A=square?1:aspect||(size?W/H:1),baseW=size?Math.min(W,H*A):1,baseH=baseW/A;
  const region=v=>{const w=baseW/v.s,h=baseH/v.s;return {w,h,x:(W-w)/2*(1-v.x),y:(H-h)/2*(1-v.y)};};
  const crop=size?region(view):null;
  const clampView=v=>({s:Math.min(FRAME_MAX_ZOOM,Math.max(1,v.s)),x:Math.max(-1,Math.min(1,v.x)),y:Math.max(-1,Math.min(1,v.y))});
  const zoom=f=>setView(v=>clampView({...v,s:v.s*f}));
  React.useEffect(()=>{const el=stageRef.current;if(!el||!size)return;const wheel=e=>{e.preventDefault();zoom(Math.exp(-Math.max(-60,Math.min(60,e.deltaY))*0.004));};el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);},[size]);
  const pan=(v,dx,dy)=>{const box=frameRef.current?.getBoundingClientRect?.(),r=region(v),k=box&&box.width?box.width/r.w:1;
    return clampView({...v,x:W-r.w>0.5?v.x+2*dx/((W-r.w)*k):0,y:H-r.h>0.5?v.y+2*dy/((H-r.h)*k):0});};
  const down=e=>{if(!size||e.button>0)return;e.preventDefault();e.currentTarget.setPointerCapture?.(e.pointerId);pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});const list=[...pointers.current.values()];
    drag.current=list.length>=2?{pinch:Math.hypot(list[0].x-list[1].x,list[0].y-list[1].y)||1,view}:{x:e.clientX,y:e.clientY,view};};
  const move=e=>{const d=drag.current;if(!d||!pointers.current.has(e.pointerId))return;pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(d.pinch){const list=[...pointers.current.values()];if(list.length<2)return;setView(clampView({...d.view,s:d.view.s*(Math.hypot(list[0].x-list[1].x,list[0].y-list[1].y)||1)/d.pinch}));return;}
    setView(pan(d.view,e.clientX-d.x,e.clientY-d.y));};
  const up=e=>{pointers.current.delete(e.pointerId);if(!pointers.current.size)drag.current=null;else{const [p]=pointers.current.values();drag.current={x:p.x,y:p.y,view};}};
  const key=e=>{if(!size)return;const moves={ArrowLeft:[24,0],ArrowRight:[-24,0],ArrowUp:[0,24],ArrowDown:[0,-24]};
    if(moves[e.key]){e.preventDefault();setView(v=>pan(v,moves[e.key][0],moves[e.key][1]));}
    else if(e.key==='+'||e.key==='='){e.preventDefault();zoom(1.25);}else if(e.key==='-'||e.key==='_'){e.preventDefault();zoom(0.8);}else if(e.key==='0'||e.key==='Home'){e.preventDefault();setView({s:1,x:0,y:0});}};
  React.useEffect(()=>{if(!size||!start)return;const side=Math.sqrt(start.w*W*start.h*H),s=Math.min(FRAME_MAX_ZOOM,Math.max(1,baseW/side)),w=baseW/s,hh=baseH/s;
    const at=(full,part,from)=>full-part>0.5?1-2*Math.max(0,Math.min(full-part,from-part/2))/(full-part):0;
    setView(clampView({s,x:at(W,w,(start.x+start.w/2)*W),y:at(H,hh,(start.y+start.h/2)*H)}));},[size]);
  const moved=view.s!==1||view.x!==0||view.y!==0,changed=!!size&&(moved||Math.abs(W/H-A)>0.005);
  async function done(){
    if(!changed)return onDone(file);
    setBusy(true);setError('');
    try{
      const scale=limit?Math.min(1,limit/Math.max(crop.w,crop.h)):1,outW=Math.max(1,Math.round(crop.w*scale)),outH=Math.max(1,Math.round(crop.h*scale));
      const c=document.createElement('canvas');c.width=outW;c.height=outH;c.getContext('2d').drawImage(imgRef.current,crop.x,crop.y,crop.w,crop.h,0,0,outW,outH);
      let blob=await new Promise(r=>c.toBlob(r,'image/webp',0.95)),ext='webp';
      if(!blob||blob.type!=='image/webp'){blob=await new Promise(r=>c.toBlob(r,'image/png'));ext='png';}
      if(!blob)throw new Error((globalThis.__dshTavernT?.("assetPackFigureUi.389d68a0") ?? "无法处理这张图片"));
      onDone(new File([blob],fileStem(file.name)+'.'+ext,{type:'image/'+ext}));
    }catch(e){setError(errorText(e));setBusy(false);}
  }
  const pct=v=>(100*v).toFixed(3)+'%';
  const enter=e=>{if(e.key==='Enter'&&!e.defaultPrevented&&e.target?.tagName!=='BUTTON'&&!busy&&size){e.preventDefault();done();}};
  return h('div',{className:'ap-framer',onKeyDown:enter},
    h('div',{ref:stageRef,className:'ap-framer-stage',onPointerDown:down,onPointerMove:move,onPointerUp:up,onPointerCancel:up},
      h('div',{ref:frameRef,className:'ap-framer-frame','data-shape':square?'square':'free',style:{'--frame-a':String(A)},tabIndex:0,'data-autofocus':true,role:'group','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.429c0ef2") ?? "调整图片：拖动移动，滚轮或 + / - 缩放，0 复位"),
          onKeyDown:key},
        url&&h('img',{ref:imgRef,src:url,alt:'',draggable:false,onLoad:e=>{const img=e.currentTarget;setSize({w:img.naturalWidth,h:img.naturalHeight});},onError:()=>setError((globalThis.__dshTavernT?.("assetPackFigureUi.a338bfb6") ?? "无法读取这张图片")),
          style:crop?{width:pct(W/crop.w),height:pct(H/crop.h),left:pct(-crop.x/crop.w),top:pct(-crop.y/crop.h)}:{visibility:'hidden'}}),
        !size&&!error&&h(Spinner,{key:'framer',fill:true}))),
    h('div',{className:'ap-framer-tools'},
      h(IconButton,{icon:'minus',label:(globalThis.__dshTavernT?.("assetPackFigureUi.11f8516f") ?? "缩小"),disabled:!size||view.s<=1,onClick:()=>zoom(0.8)}),
      h(Slider,{className:'ap-framer-zoom',label:'缩放',min:1,max:FRAME_MAX_ZOOM,step:0.01,value:view.s,disabled:!size,reset:1,
        valueText:v=>Math.round(v*100)+'%',output:v=>Math.round(v*100)+'%',onChange:s=>setView(v=>clampView({...v,s}))}),
      h(IconButton,{icon:'plus',label:(globalThis.__dshTavernT?.("assetPackFigureUi.d7f48a05") ?? "放大"),disabled:!size||view.s>=FRAME_MAX_ZOOM,onClick:()=>zoom(1.25)}),
      // 复位 is an icon button like 缩小 / 放大 (was a chip button).
      h(IconButton,{icon:'reset',label:(globalThis.__dshTavernT?.("assetPackFigureUi.52a5c38f") ?? "复位"),disabled:!moved,onClick:()=>setView({s:1,x:0,y:0})})),
    error&&h('p',{className:'ap-alert',role:'alert'},error),
    h(Actions,null,h(Button,{disabled:busy,onClick:onCancel},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),h(Button,{primary:true,disabled:busy||!size,onClick:done},busy?(globalThis.__dshTavernT?.("common.ce9fd54c") ?? "正在处理…"):(globalThis.__dshTavernT?.("assetPackFigureUi.a8d6e57a") ?? "使用这张"))));
}
// 差分: a roster of faces in the fixed order (平和 first with its 默认 mark — r4: 「默认」, the emotion shown when no other applies; was 「休息」 —, then the built-ins, then the figure's own),
// like a game's character roster. A face is the selected outfit's variant of the asset on show (Live2D expression, 立绘
// head, 头像) for that emotion; unmapped ones show 平和 greyed with a dashed ring, nothing at all is the silhouette, and
// both carry the upload badge where the asset takes a picture (v3.1). Clicking one previews it and expands just that emotion under the roster: the figure's
// 使用情景 and this outfit's media (expression / motion / sprite / uploads / crop). Clicking it again folds it.
const NEW_EMOTION=':new';
// the figure's per-差分 text (data key `guidance`, unchanged) reads
// 「使用情景」: it tells the AI when to use the 差分, so an empty one shows a situation as its placeholder (never helper text).
const guidanceExample=()=> (globalThis.__dshTavernT?.("assetPackFigureUi.702e1130") ?? "例：什么时候用这个差分");
const USAGE_HELP=(globalThis.__dshTavernT?.("assetPackFigureUi.65a86b55") ?? "告诉 AI 什么时候用这个差分，例如「被夸奖时」，留空就不发送。");
// the selected outfit's own 「使用情景」 (data key `guidance`, ≤ 80 字) — the
// 差分 row's field and (?) style; it goes to the director with the outfit, so the director knows when to switch to it.
const OUTFIT_USAGE_HELP=(globalThis.__dshTavernT?.("assetPackFigureUi.50c4d4b2") ?? "告诉导演什么时候换上这套服装，例如「在中转站工作时」，留空就不发送。");
// no title and no heading row — the roster already shows which 差分 is open.
// The open 差分 is inline 「label value」 rows (InlineField): 名称 (a custom
// 差分 only — the old title input), 使用情景 (multi-line, wrapping in the value column, borderless, edited on click), then
// the asset's media rows. Fold is a quiet icon at the end of the first row.
// no action line — 设为默认外观 is in the 差分 heading's ⋯; deleting the 差分
// (「删除差分…」) and its picture (「删除这张…」) are the tile's menu.
// the selected tile's request line comes first (待采用 / 生成中 / 生图失败 with its actions,
// GenCellStatus), and 「回退」 follows 使用情景 — one InlineField menu, every view alike.
// `pool`: the 立绘 view's 「同义图片」 row (FigureStatePool) or, for a 差分 of one picture, its 「＋ 同义图片」 chip.
function EmotionDetail({row,validName,save,onClose,media,stand=null,status=null,pool=null}) {
  return h('div',{className:'ap-selection-detail ap-emotion-detail',role:'group','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1b028de0", { p0: row.label }) : (row.label+'设置'))},
    h(InlineGrid,{columns:1,pencil:true,className:'ap-emotion-fields',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.a0af9e3a", { p0: row.label }) : (row.label+'字段'))},
      status,
      h(InlineField,{kind:'text',label:(globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"),controlLabel:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.ff2ebb03", { p0: row.label }) : (row.label+'名称')),className:'is-name',value:row.label,maxLength:4,validate:v=>validName(v,row.id),onCommit:v=>save(row.id,{label:v})}),
      h(InlineField,{kind:'text',multiline:true,label:(globalThis.__dshTavernT?.("common.d138b18c") ?? "使用情景"),controlLabel:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.a723cf89", { p0: row.label }) : (row.label+'使用情景')),help:h(Help,{text:USAGE_HELP,label:(globalThis.__dshTavernT?.("assetPackFigureUi.7e2019a4") ?? "使用情景 说明")}),className:'is-usage',hideEmpty:true,
        value:row.guidance||'',placeholder:guidanceExample(row),maxLength:60,validate:v=>v.length<=60?'':(globalThis.__dshTavernT?.("assetPackFigureUi.54fc1114") ?? "使用情景最多 60 字"),onCommit:v=>save(row.id,{guidance:v})}),
      stand&&h(InlineField,{kind:'menu',label:(globalThis.__dshTavernT?.("common.dedece75") ?? "回退"),controlLabel:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.38441f44", { p0: row.label }) : (row.label+'回退')),help:h(Help,{text:STAND_HELP,label:(globalThis.__dshTavernT?.("assetPackFigureUi.ab22b2f3") ?? "回退 说明")}),className:'is-stand',
        value:stand.value,options:stand.options,onCommit:stand.onCommit}),
      pool,
      media),
    h('span',{className:'ap-emotion-tools'},
      h(IconButton,{icon:'close',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.48a93f56", { p0: row.label }) : ('收起 '+row.label)),onClick:onClose})));
}
// The 服装 heading's ⋯ (figure select): 「删除…」 enters the grid's delete mode. Same menu as the 差分 heading's ⋯.
// an outfit ×
// 差分 without its own picture is 'missing' (缺图: the stage falls back with a warning) or 'fallback' (缺图时用: a chosen
// 差分 stands in silently — outfit.fallbackEmotions + fallbackTo, set from the tile menu's 「设置回退 ›」 or the detail's
// 「回退」 field through setFigureEmotionFallback); 'covered' is a stale mark under a real picture (the picture wins).
// The corner ⚠ 「不需要」 disc is gone: one way to say it, with the stand-in named.
const FALLBACK_STATES={has:(globalThis.__dshTavernT?.("assetPackFigureUi.b69e0e0f") ?? "有图"),missing:(globalThis.__dshTavernT?.("assetPackFigureUi.b77a5f2a") ?? "缺图"),fallback:(globalThis.__dshTavernT?.("common.dedece75") ?? "回退"),covered:(globalThis.__dshTavernT?.("assetPackFigureUi.b69e0e0f") ?? "有图")};
const STAND_HELP=(globalThis.__dshTavernT?.("assetPackFigureUi.ac44f876") ?? "这套服装缺这个差分的图时，舞台上改用哪个差分的图；选「无回退」则用默认差分并提示缺图。");
// The 「回退」 choices of one 差分: '' (无回退), the default 差分, or any other declared 差分 (Live2D, 立绘 and 头像 alike).
function standInValue(outfit,id){return outfit?.fallbackEmotions?.includes(id)?outfit.fallbackTo?.[id]||outfit.defaultEmotion:'';}
function standInOptions(outfit,rows,id){
  return [{value:'',label:(globalThis.__dshTavernT?.("assetPackFigureUi.db9e6775") ?? "无回退")},...rows.filter(r=>r.id!==id).sort((a,b)=>(b.id===outfit.defaultEmotion)-(a.id===outfit.defaultEmotion)).map(r=>({value:r.id,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.c70cb57d", { p0: r.label }) : ('回退为「'+r.label+'」'))}))];
}
function OutfitMenu({count,disabled,onDelete}) {
  return h(Popover,{label:(globalThis.__dshTavernT?.("assetPackFigureUi.5695bc16") ?? "服装操作"),className:'ap-kind-menu-anchor ap-outfit-menu',trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT?.("assetPackFigureUi.5695bc16") ?? "服装操作"),'aria-expanded':open,disabled,onClick:toggle}),
    content:close=>h(MenuItem,{danger:true,disabled:!count,title:count?undefined:(globalThis.__dshTavernT?.("assetPackFigureUi.41e6d358") ?? "还没有服装"),onClick:()=>{close();onDelete();}},h(Glyph,{name:'remove'}),h('span',null,(globalThis.__dshTavernT?.("assetPackFigureUi.9739a13a") ?? "删除服装…")))});
}
// 同义图片: the pictures of one 差分 in this outfit's image pool (author-only; the stage picks among them, the 预览图 is the
// one the editor and a first entrance show; changing it or removing a picture never changes committed chat images).
// It is a row of the open 差分's detail in the 立绘 view, in the roster's language (owner 12-03: the old standalone section
// between 服装 and 差分 — heading, paragraph, stacked buttons — was shown for every 差分 once every pack became pooled):
// a 差分 of one picture has nothing to choose, so it shows only the dashed 「＋ 同义图片」 chip (poolParts); from two on,
// the row lists the pictures — a click makes one the 预览图, its menu (right click, long press, Shift+F10: EmotionCell)
// holds 设为预览图 / 上传头像… / 移出…, and the dashed ＋ tile adds one more.
const POOL_HELP=(globalThis.__dshTavernT?.("assetPackFigureUi.52f914fd") ?? "同一差分可以放几张图，舞台每次换上这个差分时从中挑一张；首次出场用预览图。");
function poolUpdate(writeOutfit,stateId,make) {
  return writeOutfit(o=>{
    const current=o.sprite.imagePools[stateId];
    if(!current)throw new Error((globalThis.__dshTavernT?.("assetPackFigureUi.c84f9eac") ?? "这个差分的图片已变化，请刷新"));
    return {...o,sprite:{...o.sprite,imagePools:{...o.sprite.imagePools,[stateId]:make(current)}}};
  });
}
function FileInput({inputRef,onFile}) {
  return h('input',{ref:inputRef,type:'file',accept:IMAGE_ACCEPT,hidden:true,tabIndex:-1,'aria-hidden':true,onChange:event=>{const file=event.target.files?.[0];event.target.value='';if(file)onFile(file);}});
}
// The 「＋ 同义图片」 chip of a one-picture 差分 (InlineGrid's InlineSectionAdd chip) opens the file picker itself.
function PoolAddChip({chip,onFile}) {
  const input=React.useRef(null);
  return h(React.Fragment,null,h('button',{...chip.props,onClick:()=>input.current?.click?.()},...chip.children),h(FileInput,{inputRef:input,onFile}));
}
function FigureStatePool({binding,pack,figure,outfit,manifest,state,writeOutfit,upload,uploadAvatar,ask}) {
  const input=React.useRef(null),avatarInput=React.useRef(null),avatarImage=React.useRef(null),pool=outfit.sprite.imagePools[state.id];
  const update=make=>poolUpdate(writeOutfit,state.id,make);
  const preview=id=>update(p=>{if(!p.imageIds.includes(id))throw new Error((globalThis.__dshTavernT?.("assetPackFigureUi.ea708e78") ?? "这张图已移出"));return {...p,defaultImageId:id};});
  const askRemove=(id,name)=>ask({title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.b790eea8", { p0: name, p1: state.label }) : ('把'+name+'移出「'+state.label+'」？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.64c1f9b2", { p0: state.label }) : ('以后换上「'+state.label+'」时不再用这张图；已有的聊天画面和这张图的头像、口型、校准保留。')),confirmLabel:(globalThis.__dshTavernT?.("assetPackFigureUi.0d01c5a3") ?? "移出"),danger:true,
    onConfirm:()=>update(p=>{const imageIds=p.imageIds.filter(value=>value!==id);if(!imageIds.length)throw new Error((globalThis.__dshTavernT?.("assetPackFigureUi.5f868728") ?? "至少保留一张图"));return {imageIds,defaultImageId:p.defaultImageId===id?imageIds[0]:p.defaultImageId};})});
  return h(InlineRow,{label:(globalThis.__dshTavernT?.("assetPackFigureUi.a73b0199") ?? "同义图片"),help:h(Help,{text:POOL_HELP,label:(globalThis.__dshTavernT?.("assetPackFigureUi.a64b346e") ?? "同义图片 说明")}),className:'ap-map-prop ap-pool-prop'},
    h('div',{className:'ap-emotion-roster ap-pool-roster',role:'list','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.390aafb0", { p0: state.label }) : (state.label+'同义图片'))},
      pool.imageIds.map((id,index)=>{
        const isPreview=pool.defaultImageId===id,name=isPreview?(globalThis.__dshTavernT?.("assetPackFigureUi.81946fbf") ?? "预览图"):(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.62f5262b", { p0: index+1 }) : ('图 '+(index+1))),bust=stateBust(outfit,spriteEmotionState(manifest,id));
        const content=close=>h('div',{className:'ap-cell-menu'},
          h('div',{className:'ap-cell-menu-head','aria-hidden':true},h('b',null,name)),
          h('button',{type:'button',role:'menuitemradio','aria-checked':isPreview,className:'ap-menu-item',onClick:()=>{close();if(!isPreview)preview(id);}},
            h(Glyph,{name:'eye'}),h('span',{className:'ap-cell-menu-text'},h('span',null,(globalThis.__dshTavernT?.("assetPackFigureUi.e9b72e0d") ?? "设为预览图"))),isPreview&&h('span',{className:'ap-state-check'},h(Glyph,{name:'check'}))),
          uploadAvatar&&h(MenuItem,{onClick:()=>{close();avatarImage.current=id;avatarInput.current?.click?.();}},h(Glyph,{name:'upload'}),h('span',{className:'ap-cell-menu-text'},h('span',null,(globalThis.__dshTavernT?.("assetPackFigureUi.a8a9f567") ?? "上传头像…")))),
          h(MenuItem,{danger:true,disabled:pool.imageIds.length<2,title:pool.imageIds.length<2?(globalThis.__dshTavernT?.("assetPackFigureUi.5f868728") ?? "至少保留一张图"):undefined,onClick:()=>{close();askRemove(id,isPreview?(globalThis.__dshTavernT?.("assetPackFigureUi.81946fbf") ?? "预览图"):(globalThis.__dshTavernT?.("assetPackFigureUi.b2e4ff69") ?? "这张图"));}},
            h(Glyph,{name:'remove'}),h('span',{className:'ap-cell-menu-text'},h('span',null,(globalThis.__dshTavernT?.("assetPackFigureUi.cf8bd203") ?? "移出…")))));
        return h(EmotionCell,{key:id,className:'ap-emotion-cell','data-selected':isPreview||undefined,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.4bea0cbb", { p0: state.label, p1: name }) : (state.label+' '+name+' 操作')),content,
          button:trigger=>h('button',{type:'button',className:'ap-face','aria-label':name,'aria-pressed':isPreview,title:isPreview?(globalThis.__dshTavernT?.("assetPackFigureUi.81946fbf") ?? "预览图"):(globalThis.__dshTavernT?.("assetPackFigureUi.e9b72e0d") ?? "设为预览图"),...trigger,onClick:()=>{if(!isPreview)preview(id);}},
            h('span',{className:'ap-face-art'},bust&&h(BustArt,{binding,packId:pack.manifest.id,bust,figure,frame:CAST_FACE})),h('span',{className:'ap-face-name'},name))});
      }),
      upload&&h('div',{role:'listitem',className:'ap-emotion-cell'},
        h('button',{type:'button',className:'ap-face-add','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.478adb7a") ?? "添加同义图片"),title:(globalThis.__dshTavernT?.("assetPackFigureUi.478adb7a") ?? "添加同义图片"),onClick:()=>input.current?.click?.()},h('span',{className:'ap-face-art'},h(Glyph,{name:'plus'}))))),
    upload&&h(FileInput,{inputRef:input,onFile:upload}),
    uploadAvatar&&h(FileInput,{inputRef:avatarInput,onFile:file=>uploadAvatar(file,avatarImage.current)}));
}
// The open 差分's 同义图片 part of its detail (立绘 view of a pooled outfit): the row from two pictures, the chip for one,
// nothing for a 差分 without a picture (its first one is the tile's 上传 / 生成).
function poolParts({outfit,state,upload,...rest}) {
  const pool=outfit?.sprite?.imagePools?.[state.id];
  if(!pool)return null;
  if(pool.imageIds.length>1)return h(FigureStatePool,{key:'pool',outfit,state,upload,...rest});
  return upload?h(InlineSectionAdd,{key:'pool-add',label:(globalThis.__dshTavernT?.("assetPackFigureUi.a73b0199") ?? "同义图片"),render:chip=>h(PoolAddChip,{chip,onFile:upload})}):null;
}
// One picture tile with its own menu (useContextMenu, as the 生图 wall's tiles).
function EmotionCell({label,content,onMenu,button,children,...cell}) {
  const menu=useContextMenu({label,content,onMenu});
  return h('div',{role:'listitem',...cell,...menu.target},menu.layer,button(menu.trigger),children);
}
function FigureEmotions({binding,pack,figure,outfit,manifest,rows,faces,selected,onSelect,write,writeOutfit,upload,pick,layered=false,onGen,kind,setKind,kindMenu,genTools=null,notices=null,menuFor=null,statusFor=null,decideFor=null,createCustom,addExisting,aimNew,onFallback=null,poolFor=null}) {
  const [open,setOpen]=React.useState(null),[name,setName]=React.useState(''),[error,setError]=React.useState(''),[customFile,setCustomFile]=React.useState(null),[menuPage,setMenuPage]=React.useState('');
  const single=figure.emotions?.length===1 && figure.emotions[0].label===undefined;
  const singleId=single?figure.emotions[0].id:null;
  const validName=(value,id)=>{const v=value.trim();return !v||[...v].length>4?(globalThis.__dshTavernT?.("assetPackFigureUi.60e3e526") ?? "名称需为 1–4 字"):figureEditorEmotions(figure).some(row=>row.id!==id&&[row.id,row.label.toLowerCase()].includes(v.toLowerCase()))?(globalThis.__dshTavernT?.("assetPackFigureUi.46d17862") ?? "差分名称重复"):'';};
  const save=(id,patch)=>write(f=>{const list=f.emotions||[],old=list.find(e=>e.id===id)||{id},next={...old,...patch};if(!next.guidance)delete next.guidance;return {emotions:list.map(row=>row.id===id?next:row)};});
  const reset=()=>{setName('');setError('');setCustomFile(null);};
  // a 差分 belongs to the outfit that declares it (outfitEmotionRows), in every view — so it is
  // always added with its 立绘 (a bare name would vanish from this outfit's list).
  // ＋ takes a typed name only. A name the figure already resolves (the
  // shared names of the built-in keys, or one of its own 差分) adds that 差分 to this outfit under its existing key
  // (addExisting: the same upload as filling a missing slot); a new name declares a new 差分 (createCustom).
  const known=label=>!single&&figureEditorEmotions(figure).find(row=>row.label===label||row.id===label.toLowerCase());
  const newProblem=label=>{if(!label||[...label].length>4)return (globalThis.__dshTavernT?.("assetPackFigureUi.60e3e526") ?? "名称需为 1–4 字");const k=known(label);if(k)return rows.some(r=>r.id===k.id)?(globalThis.__dshTavernT?.("assetPackFigureUi.d0ecd4bc") ?? "这套服装已有这个差分"):'';
    return '';};
  // ✦: no picture yet — 「生图」 aimed at the typed name (its existing key, or a new 差分 declared on the figure first).
  function aim(){const label=name.trim(),problem=newProblem(label);setError(problem);if(problem)return;
    if(single)return save(singleId,{label}).then(()=>{reset();setOpen(null);onGen?.dialog?.('sprite',singleId,'gen');}).catch(e=>setError(errorText(e)));
    const k=known(label),id=k?k.id:newResourceKey('e').slice(0,24);
    return aimNew(id,k?null:label).then(()=>{reset();setOpen(null);}).catch(e=>setError(errorText(e)));}
  function add(){const label=name.trim(),problem=newProblem(label);setError(problem);if(problem)return;
    if(single)return save(singleId,{label}).then(()=>customFile?addExisting(singleId,customFile):null).then(()=>{reset();setOpen(singleId);onSelect(singleId);}).catch(e=>setError(errorText(e)));
    const k=known(label),id=k?k.id:newResourceKey('e').slice(0,24);
    return (!customFile?aimNew(id,k?null:label,false):k?addExisting(id,customFile):createCustom({id,label},customFile)).then(()=>{reset();setOpen(id);onSelect(id);}).catch(e=>setError(errorText(e)));}
  const toggle=id=>{onSelect(id);setOpen(open===id?null:id);};
  const row=rows.find(r=>r.id===open);
  // 模型 is one model per outfit: without one, the roster's place is one short phrase (its 「导入模型」 is in the heading).
  const liveEmpty=isModelKind(kind)&&!!outfit&&!outfit.live2d&&!outfit.spine;
  // the ? says 使用情景 (the opened 差分's text).
  // the heading row is 「差分 N (?)」 with the ⋯ (or the delete mode's
  // 「已选 N」 · 取消 · 删除) at its right end, on PC and phone alike; the 模型 / 立绘 / 头像 switch is its own full-width row below.
  // the heading's tools carry the generation state of the view — 「✦ 生成缺失立绘」 / 「✦ 生成缺失头像」, 「生成中 a/b ·
  // 停止」 or 「N 张待采用 · 全部采用」 (genTools) — before the ⋯; the 模型 view puts 「导入模型」 there (model tab).
  const head=h(React.Fragment,null,h('h4',{className:'ap-sub ap-emotion-head'},single?(globalThis.__dshTavernT?.("assetPackFigureUi.d57fe43c") ?? "无差分"):(globalThis.__dshTavernT?.("common.f611e26f") ?? "差分"),!single&&h('span',null,rows.length),h(Help,{text:(globalThis.__dshTavernT?.("assetPackFigureUi.c2555499") ?? "人物的所有服装共用一张差分名单，模型、立绘、头像各自制作。右键格子（手机上点一下）打开菜单：生成、重画、上传、删除、设置回退。"),label:(globalThis.__dshTavernT?.("common.8c3049a1") ?? "差分 说明")}),
    outfit&&(kindMenu||genTools)&&h('span',{className:'ap-sub-tools'},genTools,kindMenu)),
    outfit&&h('div',{className:'ap-asset-kind-row'},h(AssetKindSwitch,{kind,outfit,onChange:k=>{setKind(k);}})),upload.lines,notices);
  // Escape folds the open emotion (from its face or inside it) before it would close the modal.
  return h('section',{className:'ap-fe-section','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.4a05fd3a") ?? "人物差分"),'data-asset':kind,onKeyDown:e=>{if(e.key!=='Escape'||e.defaultPrevented)return;
      if(open!==null){e.stopPropagation();reset();setOpen(null);}}},head,
    // no model = the empty phrase (R18); the heading's 「导入模型」 adds one.
    liveEmpty?h(EmptyState,{compact:true,noun:(globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型")}):
    single?h('div',null,h(CatAddTile,{label:(globalThis.__dshTavernT?.("common.51eca985") ?? "添加差分"),onClick:()=>{reset();setOpen(NEW_EMOTION);}})):
    h('div',{className:'ap-emotion-roster',role:'list'},
      // a missing slot is the same in every view — the dashed tile with a ✦
      // (SlotMissing). in 立绘 / 头像 a tile is the trigger of its own menu (right click
      // or Shift+F10; a long press on touch — EmotionCell: 生成… / 重画… / 改图… / 上传 / 设置回退 › / 删除…, by its state — menuFor), and a request runs in the tile
      // itself, as in 生图: a ring and the time, 「排队」, ⚠ (GenFaceMarks), the candidate with the ✕｜✓ pill (decideFor). A 差分 the outfit
      // lets another stand in for (回退) shows that picture dimmed with ↩ and its name; a real picture always wins.
      rows.map(r=>{const face=faces[r.id]||{},isDefault=!!outfit&&r.id===outfit.defaultEmotion,marked=!!outfit&&!isDefault&&!!outfit.fallbackEmotions?.includes(r.id);
        const cell=face.cell,state=cell?.state||'idle',candidate=state==='candidate',gap=!!outfit&&!face.mapped&&!candidate;
        const missing=gap&&(!marked||state!=='idle'),fallback=gap&&marked&&state==='idle',use=fallback?outfit.fallbackTo?.[r.id]||outfit.defaultEmotion:null,useRow=use&&rows.find(x=>x.id===use);
        const fbState=!outfit?null:face.mapped?(marked?'covered':'has'):marked?'fallback':'missing';
        // A failed request says why on hover (「生图失败：<reason>」) instead of 「缺图」.
        const said=isDefault||!fbState||fbState==='has'||fbState==='covered'||state==='failed'?'':fbState==='fallback'?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.c70cb57d", { p0: useRow?.label||'' }) : ('回退为「'+(useRow?.label||'')+'」')):(globalThis.__dshTavernT?.("assetPackFigureUi.b77a5f2a") ?? "缺图"),busy=state==='failed'?genFailText(cell.error):state!=='idle'?GEN_CELL_WORDS[state]:'';
        const tip=[r.label,said,busy].filter(Boolean).join(' · ');
        // one colour for every 差分 tile — the theme accent (no per-差分 rings).
        // no 「默认」 badge on 平和 (always the fallback, nothing to choose).
        const menu=!!menuFor&&!!outfit;
        const faceProps={'aria-expanded':menu?undefined:open===r.id,'aria-pressed':selected===r.id,title:tip,onClick:()=>toggle(r.id)};
        const art=h('span',{className:'ap-face-art'},candidate?h(GenFaceCandidate,{gen:onGen.gen,cell,kind}):missing?h(SlotMissing,{mark:state==='idle'}):
            fallback?h('span',{className:'ap-face-fallback-art'},faces[use]?.art||null):face.art||h('span',{className:'ap-art-missing'}),
          cell&&h(GenFaceMarks,{cell}),fallback&&useRow&&h('span',{className:'ap-face-use'},h(Glyph,{name:'fallback'}),h('span',null,useRow.label)));
        const button=extra=>h('button',{type:'button',className:'ap-face','aria-label':r.label,'aria-description':[said,busy].filter(Boolean).join(' · ')||undefined,
          'data-missing':missing||undefined,'data-fallback':fallback||undefined,'data-gen':state!=='idle'?state:undefined,'data-empty':!missing&&!fallback&&!candidate&&!face.art||undefined,...faceProps,...extra},art,h('span',{className:'ap-face-name'},r.label));
        return h('div',{key:r.id,role:'listitem',className:'ap-emotion-cell','data-selected':selected===r.id||undefined,'data-fallback-state':fbState||undefined,'data-gen-state':state!=='idle'?state:undefined},
          menu?h(Popover,{label:r.label+(isModelKind(kind)?(globalThis.__dshTavernT?.("common.98fd0cbd") ?? "模型"):kind==='avatar'?(globalThis.__dshTavernT?.("assetPackFigureUi.4ceeeb31") ?? "头像"):(globalThis.__dshTavernT?.("assetPackFigureUi.3ba83ed2") ?? "立绘"))+(globalThis.__dshTavernT?.("common.eddbcfbd") ?? " 操作"),className:'ap-face-menu-anchor',float:true,fit:true,limit:460,
            // a tap opens the menu; a mouse click selects the 差分 (its
            // preview and detail, like a tile of any grid) and the menu is on right click / Shift+F10 (cellMenuTrigger).
            trigger:({toggle:flipMenu,open:menuOpen})=>button(cellMenuTrigger({open:menuOpen,toggle:flipMenu,onPrimary:()=>{onSelect(r.id);setOpen(r.id);},
              onMenu:()=>{onSelect(r.id);setOpen(r.id);setMenuPage('');}})),
            content:close=>menuFor(r,close,menuPage,setMenuPage)}):button({}),
          candidate&&decideFor?.(r,cell));}),
      createCustom&&h('div',{role:'listitem',className:'ap-emotion-cell'},
        h('button',{type:'button',className:'ap-face-add','aria-label':(globalThis.__dshTavernT?.("common.51eca985") ?? "添加差分"),'aria-expanded':open===NEW_EMOTION,title:(globalThis.__dshTavernT?.("common.51eca985") ?? "添加差分"),onClick:()=>{reset();setOpen(open===NEW_EMOTION?null:NEW_EMOTION);}},
          h('span',{className:'ap-face-art'},h(Glyph,{name:'plus'}))))),
    open===NEW_EMOTION&&h('div',{className:'ap-selection-detail ap-emotion-new',role:'group','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.a12a8364") ?? "新差分")},
      h('div',{className:'ap-fe-line'},h('span',{className:'ap-fe-key'},(globalThis.__dshTavernT?.("assetPackFigureUi.a12a8364") ?? "新差分")),
        h('div',{className:'ap-fe-value'},
          // InlineAdd's box (opened by the ＋ tile); Enter adds, Esc cancels.
          h(InlineAdd,{open:true,bare:true,inputClassName:'ap-emotion-new-name',label:(globalThis.__dshTavernT?.("assetPackFigureUi.08231fa0") ?? "新差分名称"),value:name,maxLength:4,invalid:!!error,onChange:v=>{setName(v);setError('');},onConfirm:()=>{add();},onCancel:()=>{reset();setOpen(null);}}),
          h('input',{type:'file',accept:IMAGE_ACCEPT,'aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.3d75ee07") ?? "新差分立绘"),onChange:e=>setCustomFile(e.target.files?.[0]||null)}),
          h(Button,{className:'ap-emotion-add',onClick:add},(globalThis.__dshTavernT?.("common.51eca985") ?? "添加差分")), // a quiet text button
          onGen?.dialog&&aimNew&&h(IconButton,{icon:'spark',label:(globalThis.__dshTavernT?.("assetPackFigureUi.a81ec7f4") ?? "生成这个差分的立绘"),onClick:aim}),h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("common.5e115ca3") ?? "取消添加"),onClick:()=>{reset();setOpen(null);}}))),
      error&&h('p',{className:'ap-field-error',role:'alert'},error)),
    !single&&!liveEmpty&&row&&h(EmotionDetail,{key:row.id,row,validName,save,onClose:()=>setOpen(null),
      // 「回退」 — which 差分 stands in while this outfit has no picture of it.
      stand:outfit&&onFallback&&row.id!==outfit.defaultEmotion?{value:standInValue(outfit,row.id),options:standInOptions(outfit,rows,row.id),
        onCommit:v=>onFallback(row.id,!!v,v&&v!==outfit.defaultEmotion?v:undefined)}:null,
      status:statusFor?.(row),
      pool:kind==='sprite'&&poolFor?poolFor(row):null,
      media:outfit&&h(EmotionMedia,{key:outfit.key+':'+kind,kind,binding,pack,figure,outfit,manifest,row,writeOutfit,upload,pick,layered,onGen})}));
}
// ---------- The preview card (v3.1, UI comment 1 / 3) ----------
// A card sized by its column (desktop: the page's visible height, v3.1 r2 — CSS only), never by the picture. A still is
// first trimmed to its drawn pixels (the alpha bounds, measured once per picture on a canvas of at most 160px, plus a 2%
// margin, cached by URL) so the figure — not the canvas margin — is framed, and it stands on the card's floor; the
// framing itself is figureFit below (r4: height first, not contain). The calibrated anatomy is not used for this: its
// figureTop is the face, not the hair (that is what cut the head). An opaque or unreadable picture is shown whole.
const inkCache=new Map();
function pictureInk(img) {
  const key=img.currentSrc||img.src;if(inkCache.has(key))return inkCache.get(key);
  let ink={left:0,top:0,right:1,bottom:1};
  try{
    const k=Math.min(1,160/Math.max(img.naturalWidth,img.naturalHeight)),w=Math.max(1,Math.round(img.naturalWidth*k)),hgt=Math.max(1,Math.round(img.naturalHeight*k));
    const c=document.createElement('canvas');c.width=w;c.height=hgt;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(img,0,0,w,hgt);
    const data=g.getImageData(0,0,w,hgt).data;let x0=w,y0=hgt,x1=-1,y1=-1;
    for(let y=0;y<hgt;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*4+3]>16){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;}
    // `cut`: the drawing runs into the canvas's bottom edge (a bust / half-body sprite, or a figure cropped at the knees).
    if(x1>=x0&&y1>=y0){const m=0.02;ink={left:Math.max(0,x0/w-m),top:Math.max(0,y0/hgt-m),right:Math.min(1,(x1+1)/w+m),bottom:Math.min(1,(y1+1)/hgt+m),cut:(y1+1)/hgt>=0.985};}
  }catch(_){}
  if(inkCache.size>200)inkCache.delete(inkCache.keys().next().value);
  inkCache.set(key,ink);return ink;
}
// ---------- Default framing (figure-editor r4) ----------
// One deterministic rule for every sprite, on its opaque bounding box (never the canvas), computed once per picture
// (pictureInk is cached) and applied by CSS against the card's live size. Inputs: the drawn aspect a = ink width / ink
// height (px), whether the drawing is cut by the canvas's bottom edge, the figure's declared height (cm), its head share
// (head ÷ figure height, calibrated anatomy only) and the ink's natural height in px. Every figure is scaled by its own
// drawn box to fill the card (r7: no headroom, the controls float; the ink box keeps a 2% margin all round): a declared
// height never shrinks the preview — comparing heights is the stage's job, where figures share a scene. Output:
//   spill  — how wide the drawing may be against the card (1 = exactly the card's width): 1.5 (a quarter cropped each
//            side) for a ≤ 0.7 aspect — normal, tall / slim, long robes; easing linearly to 1 at a ≥ 1.1 — wings, capes,
//            props, seated poses, mascots: the wider, the less is cropped, and landscape / lying / group sprites fit
//            whole. A drawing cut by the bottom edge (bust, half-body) always spills 1.5: it fills the height. A small
//            figure (≤ 128 cm declared, or a chibi / SD build: head ≥ 0.28 of the figure, ≈ 3.5 heads or fewer) never
//            spills (r4b): it is shown whole (contain), so a wide chibi (big tail, spread arms) is not blown up to crop at the sides — even when
//            its feet touch the canvas edge (a tightly cropped full body reads as `cut`; small wins).
//   maxPx  — crispness: never more than 2× the ink's own pixels (a tiny source stays small instead of blurring).
// Displayed height = min(card height, spill × card width ÷ a, maxPx); width = height × a; standing on the floor,
// centred on the ink box. The user zooms / pans from there. figureBox mirrors the CSS for tests.
const FIGURE_FIT={smallCm:128,chibiHead:0.28,spillMax:1.5,spillFrom:0.7,spillTo:1.1,maxUpscale:2};
function figureFit({aspect,cut=false,heightCm,headShare,inkPx}={}) {
  const F=FIGURE_FIT,a=aspect>0&&Number.isFinite(aspect)?aspect:0.5,cm=Number(heightCm);
  const small=cm>0&&cm<=F.smallCm||headShare>=F.chibiHead;
  const spill=small?1:cut?F.spillMax:F.spillMax-(F.spillMax-1)*Math.min(1,Math.max(0,(a-F.spillFrom)/(F.spillTo-F.spillFrom)));
  return {spill:+spill.toFixed(4),maxPx:inkPx>0?Math.round(inkPx*F.maxUpscale):null};
}
function figureBox(fit,aspect,W,H) {
  const height=Math.min(H,fit.spill*W/aspect,fit.maxPx??Infinity),width=height*aspect;
  return {width,height,cropEachSide:Math.max(0,(width-W)/2/W),heightShare:height/H};
}
// The head share of a calibrated anatomy (an estimated / derived head says nothing about the build).
function anatomyHeadShare(a) {
  if(!a||a.source==='estimated'||!(a.chin>a.headTop))return undefined;
  const feet=Number.isFinite(a.feet)?a.feet:a.visibleBottom,top=Number.isFinite(a.figureTop)?Math.min(a.figureTop,a.headTop):a.headTop;
  return feet>top?(a.chin-a.headTop)/(feet-top):undefined;
}
// end figureFit
// `overlay(style)` (optional): an element laid exactly over the picture (same box), e.g. the talking mouth (SpriteMouth).
function StandArt({binding,packId,hash,label,heightCm,headShare,overlay}) {
  const {url,failed,broken}=useStillPicture(binding,packId,hash),[fit,setFit]=React.useState(null),ready=!!url&&fit?.url===url;
  if(failed)return h('span',{className:'ap-stand ap-stand-missing',role:'img','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.8fb4b9a0", { p0: label }) : (label+'：图片未能载入')),title:(globalThis.__dshTavernT?.("assetPackFigureUi.752d3927") ?? "图片未能载入")},h(Glyph,{name:'figures'}));
  const r=ready?fit.ink:{left:0,top:0,right:1,bottom:1},sw=r.right-r.left,sh=r.bottom-r.top,pct=v=>(100*v).toFixed(3)+'%',aspect=ready?fit.w*sw/(fit.h*sh):0.5;
  const rule=ready?figureFit({aspect,cut:!!r.cut,heightCm,headShare,inkPx:fit.h*sh}):null,place={left:pct(-r.left/sw),top:pct(-r.top/sh),width:pct(1/sw),height:pct(1/sh)};
  return h('span',{className:'ap-stand ap-stand-fit',role:'img','aria-label':label},
    !ready&&h(Spinner,{key:hash,fill:true}),
    url&&h('span',{className:'ap-stand-box',style:ready?{'--fit-a':aspect.toFixed(4),'--fit-spill':String(rule.spill),...(rule.maxPx?{'--fit-max':rule.maxPx+'px'}:{})}:{visibility:'hidden'}},
      // the big picture decodes off the main thread (decoding async, then decode) before its
      // ink box is measured, so the measuring canvas never forces a synchronous decode of a full-size sprite.
      h(RevealImg,{src:url,alt:'',draggable:false,decoding:'async',style:place,onError:broken,
        onLoad:e=>{const img=e.currentTarget,measure=()=>setFit({url,w:img.naturalWidth,h:img.naturalHeight,ink:pictureInk(img)});
          if(typeof img.decode==='function')img.decode().then(measure,measure);else measure();}}),
      ready&&overlay?overlay(place):null));
}
// a talking 立绘's mouth while the editor plays a voice — the stage's
// own pieces end to end: the state's render inputs (packFigureRenderInputs: a layered state's atlas), the stage's
// per-frame step (layeredSpriteVoice) on forkLipSync's level of that audio element, and its painter (layeredSpritePaint). One canvas laid
// exactly over the still, hidden without a voice: the card is back at rest the moment playback ends or stops.
// The assets leased are the closure the stage leases for this state (asset-pack-presentation.js materialize).
function spriteMouthAssets(outfit,manifest,state) {
  const assets=outfit.sprite.assets||{},names=new Set();
  const collect=v=>{if(typeof v==='string'){if(Object.hasOwn(assets,v))names.add(v);}else if(v&&typeof v==='object')Object.values(v).forEach(collect);};
  if(manifest?.kind==='layered-static-sprites'){collect(state.stage);collect(state.mouthSet===undefined?manifest.mouthAtlas:manifest.mouthSets?.[state.mouthSet]);}
  else collect(state);
  return [...names];
}
function spriteMouthStage(packId,outfit,manifest,state,urls,key) {
  const view=manifest,map=v=>typeof v==='string'?urls[v]||v:Array.isArray(v)?v.map(map):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,map(x)])):v;
  return packFigureRenderInputs({alias:key,form:'sprite',manifest:view,state,spriteUrls:urls,spritePack:map(view),outfit,outfitKey:outfit.key,ref:{packId},
    geometry:{stage:key},media:{sprite:{identity:key}},views:{stage:true}},{}).stage;
}
function useHeldUrls(binding,packId,names,assets) {
  const key=names.map(n=>n+'='+assets[n]).join('\n'),[urls,setUrls]=React.useState(null);
  React.useEffect(()=>{let live=true;const held=[];setUrls(null);
    Promise.all(names.map(n=>holdMedia(binding,packId,assets[n]).then(m=>{if(live)held.push(m);else m.release();return [n,m.url];})))
      .then(list=>{if(live)setUrls(Object.fromEntries(list));},()=>{});
    return()=>{live=false;held.forEach(m=>m.release());};},[binding,packId,key]);
  return urls;
}
function SpriteMouth({binding,packId,outfit,manifest,state,audio,style}) {
  const assets=outfit.sprite.assets||{},urls=useHeldUrls(binding,packId,spriteMouthAssets(outfit,manifest,state),assets);
  const ref=React.useRef(null),voice=React.useRef(audio),[painted,setPainted]=React.useState(false);voice.current=audio;
  React.useEffect(()=>{
    if(!urls||typeof packFigureRenderInputs!=='function')return;
    const key='preview:'+packId+':'+outfit.key+':'+state.id;let stage=null;
    try{stage=spriteMouthStage(packId,outfit,manifest,state,urls,key);}catch(e){console.warn('[voice-preview] no talking sprite',e);return;}
    const bundle=stage?.spriteBundle;
    if(!bundle)return;
    let live=true,raf=0,last='';
    const sources=layeredSpriteUrls(bundle);
    Promise.all(sources.map(src=>{const img=new Image();img.src=src;return img.decode().then(()=>[src,img]);})).then(list=>{
      if(!live)return;const images=new Map(list),canvas=ref.current;
      const tick=()=>{
        if(!live)return;
        const a=voice.current;
        try{
          if(!a){if(last){last='';setPainted(false);}}
          else{const event=layeredSpriteVoice(key,a,true);if(event!==last){layeredSpritePaint(canvas,bundle,images,event);last=event;setPainted(true);}}
        }catch(e){console.warn('[voice-preview] talking sprite kept its still',e);return;}
        raf=forkForeground.requestAnimationFrame(tick);
      };
      tick();
    },e=>console.warn('[voice-preview] talking sprite kept its still',e));
    return()=>{live=false;forkForeground.cancelAnimationFrame(raf);};
  },[urls]);
  return h('canvas',{ref,className:'ap-stand-mouth','aria-hidden':true,'data-talking':painted&&!!audio||undefined,style:{...style,visibility:painted&&audio?'visible':'hidden'}});
}
// 「编辑」 is the figure as it plays; 「生图」 holds what only exists for image
// generation (外貌, 服装描述, 设定图); 「声音」 is everything about its voice (asset-pack-voice-ui.js VoiceTab). gen-tab redesign:
// 立绘 / 头像 are generated from 「编辑」, so a new 立绘 / 头像 waiting for a decision dots 「编辑」 and a new 设定图 dots 「生图」;
// a voice that cannot speak dots 「声音」 in the warning colour (`silent`). Without the generation tools there is no 「生图」.
function FigureTabs({tab,setTab,waiting,silent,gen=true}) {
  const tabs=[['edit',(globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑")],...(gen?[['gen',(globalThis.__dshTavernT?.("assetPackFigureUi.9612faea") ?? "生图")]]:[]),['voice',(globalThis.__dshTavernT?.("common.ab9ff81d") ?? "声音")]],go=next=>{if(next!==tab)setTab(next);};
  const keys=e=>{const i=tabs.findIndex(([v])=>v===tab),n=tabs.length,step={ArrowRight:1,ArrowLeft:-1,Home:-i,End:n-1-i}[e.key];if(step===undefined)return;e.preventDefault();
    const next=tabs[(i+step+n)%n][0];go(next);e.currentTarget.querySelector?.('[data-tab="'+next+'"]')?.focus?.();};
  return h('div',{className:'ap-fe-tabs',role:'tablist','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.84724b9d") ?? "人物页面"),onKeyDown:keys},
    tabs.map(([value,label])=>{const dot=value==='voice'?silent&&h('span',{className:'ap-fe-tab-dot is-warn','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.b04d3a23") ?? "不能发声")}):waiting?.[value]&&h('span',{className:'ap-fe-tab-dot','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.702fda21") ?? "有新图")});
      return h('button',{key:value,type:'button',role:'tab','data-tab':value,'aria-selected':tab===value,tabIndex:tab===value?0:-1,onClick:()=>go(value),
        title:value==='voice'?(silent?(globalThis.__dshTavernT?.("assetPackFigureUi.b04d3a23") ?? "不能发声"):undefined):waiting?.[value]?(globalThis.__dshTavernT?.("assetPackFigureUi.bb632f8b") ?? "有新图等你选"):undefined},label,dot||null);}));
}
// the figure's own ⋯ at the right end of the name row (after the lamp), so
// every row of the page ends on the same edge as 服装 / 差分. 复制到… and 删除人物 use the pack modal's writers (`actions`:
// {packs, packId, copy(target), remove}), when it provides them. no 重命名 —
// the name is edited in place (R23), like the outfit's 服装名.
function FigureMoreMenu({figure,actions,onRemove}) {
  const [picking,setPicking]=React.useState(null);
  return h(Popover,{label:(globalThis.__dshTavernT?.("assetPackFigureUi.2e100cd9") ?? "人物操作"),className:'ap-figure-menu',trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.7f82b9e9", { p0: figure.name }) : ('人物操作 '+figure.name)),'aria-expanded':open,onClick:()=>{setPicking(null);toggle();}}),
    content:close=>picking?h(PackTargetMenu,{packs:actions.packs||[],exclude:actions.packId,close,createLabel:picking==='move'?(globalThis.__dshTavernT?.("common.a661ea9e") ?? "创建并移动"):(globalThis.__dshTavernT?.("common.f29e13e9") ?? "创建并复制"),onPick:target=>actions[picking](target)}):h(React.Fragment,null,
      actions?.copy&&h(MenuItem,{onClick:()=>setPicking('copy')},(globalThis.__dshTavernT?.("common.33771a2d") ?? "复制到…")),
      actions?.move&&h(MenuItem,{onClick:()=>setPicking('move')},(globalThis.__dshTavernT?.("common.60f0d6d5") ?? "移动到…")),
      actions?.remove&&h(MenuItem,{danger:true,onClick:()=>{close();onRemove();}},(globalThis.__dshTavernT?.("common.57a44235") ?? "删除人物…")))});
}
const BASIC_HELP=(globalThis.__dshTavernT?.("assetPackFigureUi.687883d7") ?? "人物本身的资料，所有服装共用。");
// 方案甲: a deleted figure's 配图 外貌 either stays as an ordinary 人物库 record (the host ends the link) or goes with it.
// `choice.current` is the record to delete, or null to keep it.
// 方案甲: a figure's 外貌 and each outfit's 服装描述 live in its 配图 人物库 record (traits.face, outfit upper), the one store the
// 配图 page edits too; the stage's generation panel reads and writes them here. Writing to a figure without a record first
// creates it (the host's 新建记录); without the 配图 plugin the text cannot be written and the write says so.
function useFigureLook(binding,packId,figureId){
  const [state,setState]=React.useState(null),seq=React.useRef(0);
  React.useEffect(()=>{const at=++seq.current;setState(null);if(!figureId)return;
    binding.rpc('getFigureImageCharacter',{packId,figureId}).then(s=>{if(at===seq.current)setState(s);},()=>{if(at===seq.current)setState({status:'unavailable'});});},[binding,packId,figureId]);
  const record=state?.status==='linked'?state.character:null;
  // One write at a time, each carrying the record the previous one returned (the record is CAS-checked on every patch).
  const current=React.useRef(null),queue=React.useRef(Promise.resolve());current.current=state;
  const link=async()=>{const s=current.current;if(!s||s.status==='unavailable')throw new Error((globalThis.__dshTavernT?.("assetPackFigureUi.2dd33a22") ?? "启用配图后可编辑外貌"));if(s.status==='linked')return s;
    const linked=await binding.rpc('linkFigureImageCharacter',{packId,figureId,...(s.libraries?.length===1?{providerId:s.libraries[0].providerId}:{})});
    const next={...linked,status:'linked'};current.current=next;setState(next);return next;};
  const write=patch=>(queue.current=queue.current.catch(()=>{}).then(async()=>{
    const s=await link();
    const next=await binding.rpc('patchImageCharacter',{packId,figureId,providerId:s.providerId,characterId:s.character.id,expected:s.character,patch});
    current.current={...s,status:'linked',character:next.character};setState(current.current);
  }));
  return {status:state?.status||null,record,write,link,libraries:state?.libraries||[],
    face:record?.traits?.face||'',upper:key=>record?.outfits?.find(o=>o.id===key)?.upper||'',
    writeFace:v=>write({traits:{face:v}}),
    writeUpper:(outfit,v)=>write({outfits:[{id:outfit.key,...(record?.outfits?.some(o=>o.id===outfit.key)?{}:{name:outfit.label}),upper:v}]})};
}

function FigureImageRemoval({binding,target,choice}) {
  const [state,setState]=React.useState(null),[value,setValue]=React.useState('keep');
  React.useEffect(()=>{let live=true;binding.rpc('getFigureImageCharacter',target).then(s=>{if(live)setState(s);},()=>{});return()=>{live=false;};},[]);
  const linked=state?.status==='linked';
  choice.current=linked&&state.deletes&&value==='delete'?state:null;
  if(!linked)return null;
  if(!state.deletes)return h('p',{className:'ap-confirm-extra'},(globalThis.__dshTavernT?.("assetPackFigureUi.814ca5d2") ?? "它的生图外貌会留在配图人物库，可到配图页删除。"));
  return h(Segmented,{label:(globalThis.__dshTavernT?.("assetPackFigureUi.04941cb3") ?? "生图外貌"),value,onChange:setValue,options:[['keep',(globalThis.__dshTavernT?.("assetPackFigureUi.c09a8f81") ?? "保留生图外貌")],['delete',(globalThis.__dshTavernT?.("assetPackFigureUi.a5194f8e") ?? "一起删除")]]});
}

function FigureDetail({binding,pack,figure,commitFigure,assignFigureVoice,commitVoice,importFigureImage,importModel,importFigureSpine,figureActions,nav,narrow=false,onBack,onClose,onChanged,backLabel=(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),gen,importSettei,removeFigureImage,identityBoard,tab:tabChoice,setTab}) {
  // the figure's default outfit is its first enabled one (asset-packs.md: no
  // defaultOutfit field, order is the default) — what the stage starts with and what an opening scene without its own
  // outfit uses. Figure select: the editor no longer shows or sets it (the opening outfit is chosen in
  // 舞台设置 › 开场); it only opens on that outfit. No data change.
  const packId=pack.manifest.id,list=figure.outfits.map(o=>figureOutfitView(figure,o)),defaultKey=list.find(o=>o.enabled)?.key;
  // every voice the 声音 tab plays speaks through the preview card (usePreviewSpeech).
  const voiceStatus=useFigureVoiceStatus(binding,pack,figure),speech=usePreviewSpeech(),voicePreview=useVoicePreview(binding,speech);
  const [key,setKey]=React.useState(defaultKey||list[0]?.key),[error,setError]=React.useState(''),[face,setFace]=React.useState(list.find(o=>o.enabled)?.defaultEmotion || figure.emotions?.[0]?.id||''),[confirm,setConfirm]=React.useState(null),[nameFocus,setNameFocus]=React.useState(null);
  const [kindChoice,setKindChoice]=React.useState(null),[framing,setFraming]=React.useState(null),[spineOpen,setSpineOpen]=React.useState(false),[modelOpen,setModelOpen]=React.useState(false);
  // the 服装 grid's delete mode — the shared multi-select (useSelection,
  // SelectBar: UI standard §三.15). 差分 have none: 「删除差分…」 is each tile's menu (variant-menu).
  const outfitSel=useSelection(),pickGrid=outfitSel.on?'outfits':null;
  const setPicking=v=>{if(v?.grid==='outfits')outfitSel.start();else outfitSel.stop();};
  const tab=gen&&tabChoice==='gen'?'gen':setTab&&tabChoice==='voice'?'voice':'edit',voiceOpen=tab==='voice';
  // the 声音 tab's dot: the voice the figure speaks with (配音 on) has a problem.
  const silent=!!figure.voice&&figure.voice.source!==null&&!!voiceStatus?.issues?.length;
  React.useEffect(()=>{if(!voiceOpen)voicePreview.stop();},[voiceOpen]);
  const tabs=setTab&&h(FigureTabs,{tab,setTab,gen:!!gen,silent,waiting:gen&&{edit:gen.waiting(figure.id,['sprite','avatar','avatar-sheet']),gen:gen.waiting(figure.id,['settei'])}});
  const upload=useUpload();
  const outfit=list.find(o=>o.key===key)||list[0]||null;
  const pickOutfit=next=>{setKey(next);};
  // A new outfit's name field takes focus (and its text) once it is on show.
  // a new outfit's name opens in its editor (autoEdit: a pencil field is text at rest, with no box to focus), selected.
  const outfitNameRef=React.useRef(null);
  React.useEffect(()=>{if(!nameFocus||outfit?.key!==nameFocus)return;const input=outfitNameRef.current;setNameFocus(null);input?.focus?.();input?.select?.();},[nameFocus,outfit?.key]);
  // `onError` shows a failure beside the field that made the edit instead of in the page's banner.
  const write=(make,onError=setError)=>{setError('');return inlineWrite(commitFigure(figure.id,make),e=>onError(errorText(e)));};
  const writeOutfit=update=>write(f=>({outfits:f.outfits.map(o=>o.key===outfit.key?update(o):o)}));
  const info={figure,outfit,pack,ref:{packId,figureId:figure.id},sprites:pack.sprites};
  const manifest=outfit?.sprite&&pack.sprites?.[outfit.sprite.manifestKey];
  // a 立绘 / 头像 is made where it goes — a tile's menu, the preview card's ✦ and
  // 「生图」's rows all open the one dialog (GenDialog) aimed at this outfit, view and 差分 (`dialog`); the request then runs
  // in the tile (`cell`: genCell). Nothing jumps to another page. 「✦ 生成缺失…」 sends straight away.
  const [genNotice,setGenNotice]=React.useState(''),[accepting,setAccepting]=React.useState(false);
  const openDialog=(k,id,mode='gen')=>gen.openDialog({packId,figureId:figure.id,outfitKey:outfit.key,kind:k,emotionId:id},{mode,onOutfit:pickOutfit});
  const onGen=gen&&outfit?{gen,cell:(k,id)=>genCell(gen,{packId,figureId:figure.id,outfitKey:outfit.key,kind:k,emotionId:id}),dialog:openDialog}:null;
  // The asset on show: the one picked in the 差分 header, else the outfit's first (模型 → 立绘 → 头像); 模型 is the outfit's
  // Live2D, else its Spine (model tab).
  const kind=kindChoice==='model'?outfitModelKind(outfit):kindChoice||defaultAssetKind(outfit),showLive=kind==='live2d'&&!!outfit?.live2d;
  // a Spine outfit previews live in its own view (no face snapshots).
  const spineSource=useSpineBundleSource(binding,pack,kind==='spine'?outfit:null),showSpine=kind==='spine'&&!!outfit?.spine&&!!spineSource;
  // one 差分 list per outfit, whatever the view (outfitEmotionRows: what the outfit declares).
  const rows=outfitEmotionRows(figure,outfit,manifest);
  // One source object per bundle identity, so the live preview and the face snapshots never reload on re-render.
  const sourceKey=showLive?live2dIdentity(pack,outfit):'';
  const sourceRef=React.useRef(null);if(!sourceRef.current||sourceRef.current.key!==sourceKey)sourceRef.current={key:sourceKey,source:sourceKey?live2dSource({binding},info):null};
  const source=sourceRef.current.source,live=showLive&&source&&live2dKit?.Preview;
  const liveEntry=id=>outfit?.live2d?.emotionMap?.[id]||outfit?.live2d?.emotionMap?.[outfit.defaultEmotion];
  const shots=useLive2dShots(showLive?source:null,showLive?[...new Set(rows.map(r=>live2dExpression(liveEntry(r.id))))]:[]);
  // Uploads: a layered / lip-synced sprite cannot take a single picture (import the pack instead).
  const canSprite=!outfit?.sprite||!!simpleSpriteImages(outfit,manifest);
  // per 差分 — a missing (or still) 差分 of a layered / lip-synced /
  // hybrid 立绘 takes one picture too (spriteSlotTakesStill); only its animated states are locked.
  const takes=id=>spriteSlotTakesStill(outfit,manifest,id);
  const uploadable=k=>!!importFigureImage&&!!outfit&&(k==='avatar'||k==='sprite'&&canSprite);
  // Where a slot of this view can be generated: 立绘 (a still 差分) and 头像, when the controller is there.
  const genable=(k,id)=>!!onGen&&!!outfit&&(k==='avatar'||k==='sprite'&&takes(id));
  const pick=(k,emotion,file,o=outfit,{replace=false,imageId}={})=>{if(o.key!==outfit?.key)pickOutfit(o.key);setFraming({file,kind:k,emotion,outfitKey:o.key,replace,imageId});};
  const finishFraming=file=>{const f=framing;setFraming(null);if(f.recrop&&file===f.file)return;
    upload.run((globalThis.__dshTavernT?.("common.c5624ed9") ?? "正在上传…"),()=>importFigureImage(figure.id,f.outfitKey,f.emotion,file,f.kind,{replace:f.replace,imageId:f.imageId}));};
  // Empty outfits are drafts: author their materials and triggers before switching the lamp on.
  const addOutfit=()=>{const next=newResourceKey('outfit');write(f=>({outfits:[...f.outfits,{key:next,label:(globalThis.__dshTavernT?.("common.8d645765") ?? "新服装"),enabled:false,defaultEmotion:f.emotions?.[0]?.id}]})).then(result=>{if(result){pickOutfit(next);setNameFocus(next);}});};
  const faces={};
  for(const row of rows){
    const mapped=emotionMapped(kind,outfit,manifest,row.id);
    let art=null;
    if(kind==='live2d'){if(showLive){const url=shots.shots?.[live2dExpression(liveEntry(row.id))];art=url?h(RevealImg,{src:url,alt:'',draggable:false}):shots.status==='loading'?h(Spinner,{key:sourceKey,fill:true}):null;}}
    else if(kind==='spine'){/* no snapshots: the tile is the name; the preview card plays it */}
    else if(kind==='sprite'){const bust=outfit?.sprite&&stateBust(outfit,emotionState(outfit,manifest,row.id));if(bust)art=h(BustArt,{binding,packId,bust,figure,frame:CAST_FACE});}
    else if(outfit&&mapped)art=h(Thumb,{binding,packId,hash:outfit.avatars[outfitImageId(outfit,row.id)],crop:null,label:row.label,className:'ap-face-thumb'});
    faces[row.id]={mapped,art,gen:genable(kind,row.id),cell:onGen&&(kind==='sprite'||kind==='avatar')?onGen.cell(kind,row.id):null};
  }
  // A name is committed to the outfit before generation; empty outfits have no implicit preview slot.
  // while a voice of the 声音 page plays in a 差分 (试听's mood, a local pool), the card
  // shows that 差分 — the stage's own mood → expression / picture mapping — and returns to the picked one when it ends.
  const speaking=voiceOpen&&!!speech.audio,spoken=speaking&&speech.mood?rows.find(r=>r.id===speech.mood):null;
  const picked=spoken||rows.find(r=>r.id===face)||rows[0]||{id:'',label:''},pickedCell=faces[picked.id]?.cell||null;
  // The still for the picked emotion (立绘, or 头像 when that asset is on show); Live2D falls back to the 立绘 while loading.
  const state=outfit?.sprite&&emotionState(outfit,manifest,picked.id);
  const standing=state&&outfit.sprite.assets?.[state.stage?.src||state.src];
  // the 头像 view previews the avatar file itself, never a 立绘 crop.
  const avatarSlot=kind==='avatar'&&outfit&&emotionMapped('avatar',outfit,manifest,picked.id)?{hash:outfit.avatars[outfitImageId(outfit,picked.id)],crop:null}:null;
  // the large preview of a missing slot is the tile's empty dashed state; its ✦ opens the dialog
  // like the tile's 「生成…」 (模型 has nothing to generate: the dashed card alone; 「导入模型」 is in the 差分 heading).
  // a request in flight shows its ring and time there; a waiting candidate is shown
  // large on the checkerboard with 「待采用」 and the outfit's 设定图 in the corner to compare against.
  // with a roster the tile's menu is the one place for 生成… (R13), so the
  // card's ✦ is only a mark there; a figure without 差分 has no tiles, and its card keeps the ✦ button and the actions.
  const noRoster=figure.emotions?.length===1&&figure.emotions[0].label===undefined;
  const emptyGen=noRoster&&!isModelKind(kind)&&genable(kind,picked.id),drawing=!!pickedCell&&['running','queued'].includes(pickedCell.state);
  const empty=h(SlotMissing,{className:'ap-stand is-empty',mark:!emptyGen&&!drawing&&!isModelKind(kind)},drawing?h(GenStageWait,{cell:pickedCell}):
    emptyGen?h('button',{type:'button',className:'ap-slot-gen',tabIndex:-1,'aria-hidden':true,title:(globalThis.__dshTavernT?.("assetPackFigureUi.88422b28") ?? "生成…"),onClick:()=>openDialog(kind,picked.id,'gen')},h(Glyph,{name:'spark'})):null);
  const candidatePreview=pickedCell?.state==='candidate'?h(GenStageCandidate,{gen,binding,packId,cell:pickedCell,kind,emotionId:picked.id,settei:outfit?.settei}):null;
  const headShare=anatomyHeadShare(outfit?.sprite?.anatomy?.[state?.id]||outfit?.sprite?.anatomy?.[outfit.defaultEmotion]),liveFit={spill:aspect=>figureFit({aspect,heightCm:figure.heightCm,headShare}).spill};
  // a talking 立绘 (its 差分 has mouth frames: !takes) moves its mouth over the still
  // while the 声音 page is open and a voice plays; Live2D does it on its model. Anything else has no mouth to move.
  const talking=voiceOpen&&kind==='sprite'&&!!state&&!takes(picked.id),lipSynced=talking||kind==='live2d'&&!!live;
  const mouth=talking?place=>h(SpriteMouth,{key:outfit.key+':'+state.id,binding,packId,outfit,manifest,state,audio:speech.audio,style:place}):null;
  const sprite=standing?h(StandArt,{key:standing,binding,packId,hash:standing,label:figure.name,heightCm:figure.heightCm,headShare,overlay:mouth}):null;
  // a 差分 without its own picture that another stands in for (回退) previews what
  // the stage shows — the stand-in's picture, tagged 「回退为「X」」.
  const standUse=outfit&&(kind==='sprite'||kind==='avatar')&&!candidatePreview&&!drawing&&!(kind==='avatar'?avatarSlot:sprite)?standInValue(outfit,picked.id):'';
  const standRow=standUse?rows.find(r=>r.id===standUse):null;
  let standStill=null;
  if(standRow&&kind==='avatar'&&emotionMapped('avatar',outfit,manifest,standUse))standStill=h(Thumb,{key:'use'+outfit.avatars[standUse],binding,packId,hash:outfit.avatars[standUse],crop:null,label:figure.name,className:'ap-stand is-avatar'});
  if(standRow&&kind==='sprite'&&outfit.sprite){const s=emotionState(outfit,manifest,standUse),hash=s&&outfit.sprite.assets?.[s.stage?.src||s.src];
    if(hash)standStill=h(StandArt,{key:'use'+hash,binding,packId,hash,label:figure.name,heightCm:figure.heightCm,headShare:anatomyHeadShare(outfit.sprite.anatomy?.[s.id])||headShare});}
  const still=kind==='avatar'?(avatarSlot?h(Thumb,{key:avatarSlot.hash,binding,packId,hash:avatarSlot.hash,crop:avatarSlot.crop,label:figure.name,className:'ap-stand is-avatar'}):standStill||empty):kind==='sprite'?sprite||standStill||empty:showLive||showSpine?sprite||empty:empty;
  const previewEmpty=!candidatePreview&&!standStill&&(kind==='avatar'?!avatarSlot:kind==='sprite'?!sprite:kind==='spine'?!showSpine:!showLive);
  const recall=outfit?.recall||{mode:'keyword',keywords:[]},hidden=(recall.keywords||[]).filter(w=>outfitWordHidden(outfit,w,figure));
  const shownWords=(recall.keywords||[]).filter(w=>!outfitWordHidden(outfit,w,figure)),outfitRepeat=repeatCheck(shownWords,splitKeywords,outfitWordsProblem(outfit,figure,keywordProblem));
  // one place per action (R13) — a picture's 生成 / 重画 / 改图 / 上传 /
  // 裁切 / 删除 are its tile's menu (menuFor). The preview card keeps them only for a figure without 差分 (no tiles) and
  // Spine's 「模型与动画」 (nothing else opens it). 裁切 frames a still into a new picture through ImageFramer: 立绘 「重新裁切…」
  // re-frames this 差分's own 立绘; 头像 「从立绘裁切…」 cuts the avatar out of it (starting on its head crop) and saves it as
  // this 差分's avatar file — the one the editor and the stage show, replacing an uploaded one.
  // (figure-editor r5) the view's asset actions, for the picked emotion — icon buttons on the
  // preview card (PreviewActions), for every view (r6: the 差分 header's ⋯ no longer repeats them, FigureViewMenu):
  // 头像 上传 / 裁切 (from the 立绘) / ✦; 立绘 上传 (a new picture, picked for this emotion) / 裁切 (re-frame the shown
  // picture into a new one) / ✦; Spine 「模型与动画」 (model tab: 导入 / 替换 is the heading's 「导入模型」, 删除 its ⋯).
  const ownStill=id=>!!outfit&&genOwnSprite(outfit,manifest,id);
  const frameStill=async(row,k)=>{let media=null;
    try{media=await holdMedia(binding,packId,ownStill(row.id));const blob=await (await fetch(media.url)).blob(),ext=(blob.type.split('/')[1]||'png').replace('jpeg','jpg');
      const file=new File([blob],row.id+'.'+ext,{type:blob.type||'image/png'});
      setFraming(k==='avatar'?{file,kind:'avatar',emotion:row.id,outfitKey:outfit.key,start:spriteCropFor(outfit,row.id)}:{file,kind:'sprite',emotion:row.id,outfitKey:outfit.key,replace:true,recrop:true});}
    catch(e){setError(errorText(e));}finally{media?.release();}};
  const who='「'+picked.label+'」';
  // The preview card's ✦ for the picked emotion: 生成… (empty) or 重画… (has a picture or a waiting one) — the dialog, as the
  // tile's menu; a request behind it shows on the ✦. A 动态立绘 is replaced the tile menu's way (askReplace: asks, deletes it,
  // then opens the dialog on the empty slot).
  const dynamicSprite=id=>{const state=emotionState(outfit,manifest,id);return !!state&&!spriteStateStatic(state);};
  const dynamicPicked=kind==='sprite'&&dynamicSprite(picked.id);
  const genAction=(k,noun)=>{const cell=onGen.cell(k,picked.id),redo=emotionMapped(k,outfit,manifest,picked.id)||cell.state==='candidate',replace=k==='sprite'&&!takes(picked.id)&&!!removeFigureImage&&cell.state==='idle';
    return {icon:'spark',label:(redo?(globalThis.__dshTavernT?.("common.628ea455") ?? "重画"):(globalThis.__dshTavernT?.("common.4aa23063") ?? "生成"))+who+noun+'…',genState:['idle','queued'].includes(cell.state)?undefined:cell.state,
      onClick:()=>replace?askReplace(picked,'redraw'):openDialog(k,picked.id,redo?'redraw':'gen')};};
  const viewActions=!outfit||!picked.id&&!isModelKind(kind)||!noRoster&&!isModelKind(kind)?[]:kind==='avatar'?[
      uploadable('avatar')&&{icon:'upload',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.a185164f", { p0: who }) : ('上传'+who+'头像')),menu:(globalThis.__dshTavernT?.("assetPackFigureUi.a8a9f567") ?? "上传头像…"),file:{onFiles:([file])=>pick('avatar',picked.id,file)}},
      !!importFigureImage&&!!ownStill(picked.id)&&{icon:'crop',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.781b86bf", { p0: who }) : ('从立绘裁切'+who+'头像')),menu:(globalThis.__dshTavernT?.("assetPackFigureUi.54838528") ?? "从立绘裁切…"),onClick:()=>frameStill(picked,'avatar')},
      onGen&&genAction('avatar',(globalThis.__dshTavernT?.("assetPackFigureUi.4ceeeb31") ?? "头像"))].filter(Boolean):
    // A 动态立绘 takes a single picture only through askReplace (asked first); it has nothing to re-crop.
    kind==='sprite'?[
      !!importFigureImage&&(dynamicPicked?{icon:'upload',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.b6669669", { p0: who }) : ('上传'+who+'立绘')),onClick:()=>askReplace(picked,'upload')}:
        {icon:'upload',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.b6669669", { p0: who }) : ('上传'+who+'立绘')),menu:(globalThis.__dshTavernT?.("assetPackFigureUi.f4ec6e43") ?? "上传立绘…"),blocked:!takes(picked.id)&&LAYERED_TIP,explain:true,file:{onFiles:([file])=>pick('sprite',picked.id,file,outfit,{replace:!!ownStill(picked.id)})}}),
      !!importFigureImage&&!!standing&&!dynamicPicked&&takes(picked.id)&&{icon:'crop',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.75efabe5", { p0: who }) : ('裁切'+who+'立绘')),menu:(globalThis.__dshTavernT?.("assetPackFigureUi.c19a7e94") ?? "裁切立绘…"),onClick:()=>frameStill(picked,'sprite')},
      onGen&&genAction('sprite',(globalThis.__dshTavernT?.("assetPackFigureUi.3ba83ed2") ?? "立绘"))].filter(Boolean):
    kind==='spine'&&outfit.spine&&importFigureSpine&&spineKit?[{icon:'edit',label:(globalThis.__dshTavernT?.("assetPackFigureUi.be33a2cf") ?? "Spine 模型与动画"),onClick:()=>setSpineOpen(true)}]:[];
  // the 差分 heading's ⋯ keeps 设为默认外观 (figure.appearance: whether the stage
  // shows this figure as Live2D, 立绘 or 头像 — set nowhere else) and the view's batch requests (「删除差分…」 is the tile's
  // menu, variant-menu). 「清除「X」上传的头像」 is gone — it wrote exactly what the
  // tile's 「删除这张头像…」 writes (outfit.avatars minus that 差分), only without a confirm and in a second place.
  const look=figure.appearance||'live2d';
  const kindExtras=[];
  // the heading's one tool is 生图's (GenOutfitTool, one plan: genOutfitPlan) — in 立绘 and 头像 alike: ✦ⁿ 生成缺少的差分 (a
  // missing 立绘 with its 头像 following its 采用, or the missing 头像 of a 差分 whose 立绘 is there; never replaces a picture),
  // ✓ⁿ 全部采用, or the batch's n/m ■. 模型: 「导入模型」 (modelTools below). Replacing pictures stays the tile's 重画… / 改图….
  const viewNoun=kind==='avatar'?(globalThis.__dshTavernT?.("assetPackFigureUi.4ceeeb31") ?? "头像"):(globalThis.__dshTavernT?.("assetPackFigureUi.3ba83ed2") ?? "立绘"),genView=!!onGen&&(kind==='sprite'||kind==='avatar'),figureLook=useFigureLook(binding,pack.manifest.id,onGen?figure.id:null),basis=genView?genBasis(figure,outfit,figureLook):'';
  // The tiles show requests of this pack (a reopened modal finds its 待采用 again): the controller's list is read once a
  // 立绘 / 头像 view is on show — a local read, nothing is requested.
  React.useEffect(()=>{if(genView)gen.open();},[genView]);
  React.useEffect(()=>{setGenNotice('');},[kind,outfit?.key]);
  const cellGate=(k,id)=>k==='sprite'?(!takes(id)?LAYERED_TIP:!genBasis(figure,outfit,figureLook)?GEN_REASONS.basis:''):!genOwnSprite(outfit,manifest,id)&&!genBasis(figure,outfit,figureLook)?GEN_REASONS.basis:'';
  const acceptJobs=jobs=>{setAccepting(true);setError('');return gen.acceptAll(jobs).finally(()=>setAccepting(false));};
  const genTools=genView&&!pickGrid&&h(GenOutfitTool,{gen,plan:genOutfitPlan(gen,packId,figure,outfit,manifest,rows),basis,accepting,onAcceptAll:acceptJobs,onGate:setGenNotice,
    onStart:batch=>{setError('');batch.catch(e=>setError(errorText(e)));}});
  const showProblem=genView&&!!gen.problem&&!gen.dialog&&!gen.sheet;
  const avatarNotices=genView&&gen.avatarNotices?.(figure,outfit);
  const genNotices=(showProblem||genNotice||avatarNotices)&&h('div',{className:'ap-gen-notices'},avatarNotices,
    showProblem&&h('p',{className:'ap-gen-problem',role:'alert'},h(Glyph,{name:'warning'}),h('span',null,gen.problem)),
    genNotice&&h(GenGateNote,{text:genNotice}));
  // every 差分 tile's menu, in 模型 / 立绘 / 头像 alike, by
  // its state (mock E2): 空 生成… / 上传图片… / 设置回退 ›; 有图 重画… / 改图… / 替换为本地图片…; 待采用 采用 / 不要 / 重画… /
  // 改图… / 查看大图; 生成中 取消; 生图失败 ⚠ the reason / 重试… / 上传 / 设置回退 ›. Without any 设定 the menu says so once
  // and offers the ways to make one (no gated 生成… under it). A 动态立绘 (talks / blinks) offers the same 重画… / 替换为本地图片…
  // as a still: each asks first, because the new picture replaces it without mouth and eyes. 「设置回退 ›」 turns the menu into
  // its choices (‹ back). A gated item stays listed, unavailable, its reason as the tooltip (no grey text under it).
  // One scope per place (R13): the red tail is 「删除这张立绘（头像）…」 (this outfit's picture in this view) and 「删除差分…」
  // (the 差分 itself: the figure's one 差分 list, so every outfit's media of it) — the only place for either.
  const tileFile=React.useRef(null),tileAim=React.useRef(null);
  // 查看大图 of a tile — {hash} (a still 立绘 / 头像) or {jobId} (a waiting
  // candidate, its 采用 / 不要 / 重画… / 改图… as the viewer's corner buttons).
  const [big,setBig]=React.useState(null);
  const bigHash=(k,id)=>!outfit?null:k==='avatar'?outfit.avatars?.[outfitImageId(outfit,id)]||null:k==='sprite'?ownStill(id)||null:null;
  const bigView=big&&(big.jobId?h(CandidateImageView,{gen,jobId:big.jobId,label:big.label,actions:big.actions,onClose:()=>setBig(null)}):
    h(PackImageView,{binding,packId,hash:big.hash,label:big.label,onClose:()=>setBig(null)}));
  const pickTile=aim=>{tileAim.current=aim;tileFile.current?.click?.();};
  const tileInput=!!outfit&&h('input',{ref:tileFile,type:'file',tabIndex:-1,'aria-hidden':true,hidden:true,accept:IMAGE_ACCEPT,'aria-label':(globalThis.__dshTavernT?.("common.18104edf") ?? "选择图片"),
    onChange:e=>{const file=e.target.files?.[0],aim=tileAim.current;e.target.value='';if(!file||!aim||!outfit)return;
      if(aim.k==='settei')upload.run((globalThis.__dshTavernT?.("common.c5624ed9") ?? "正在上传…"),()=>importSettei(figure.id,outfit.key,file));else pick(aim.k,aim.id,file,outfit,{replace:aim.replace});}});
  const setStand=(id,v)=>{setError('');return figureActions.setFallback(outfit.key,id,!!v,v&&v!==outfit.defaultEmotion?v:undefined).catch(e=>setError(errorText(e)));};
  const runTile=fn=>Promise.resolve().then(fn).catch(e=>{if(e?.code==='TARGET_CHANGED')return;setError(errorText(e));});
  const askRemoveImage=(r,k,dynamic=false)=>{const noun=k==='avatar'?(globalThis.__dshTavernT?.("assetPackFigureUi.4ceeeb31") ?? "头像"):(globalThis.__dshTavernT?.("assetPackFigureUi.3ba83ed2") ?? "立绘"),kept=k==='avatar'?(globalThis.__dshTavernT?.("assetPackFigureUi.21071830") ?? "立绘、模型"):(globalThis.__dshTavernT?.("assetPackFigureUi.c5e8c997") ?? "头像、模型");
    askDelete(setConfirm,'asset-figure-image',{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.4741da73", { p0: outfit.label, p1: noun }) : ('只删「'+outfit.label+'」的这张'+noun+'？')),body:(globalThis.__dshTavernT?.("assetPackFigureUi.abde0d6e") ?? "只删除「")+outfit.label+(globalThis.__dshTavernT?.("assetPackFigureUi.56b76699") ?? "」里「")+r.label+(globalThis.__dshTavernT?.("assetPackFigureUi.2d1cc980") ?? "」的这张")+(dynamic?(globalThis.__dshTavernT?.("assetPackFigureUi.748da564") ?? "动态立绘，连同它的口型和眨眼"):noun)+'；'+(list.length>1?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.d6fa57a0", { p0: r.label }) : ('其他服装的「'+r.label+'」不受影响，')):'')+(globalThis.__dshTavernT?.("assetPackFigureUi.9b2a1fc9") ?? "差分「")+r.label+(globalThis.__dshTavernT?.("assetPackFigureUi.d004b9e6") ?? "」和它的")+kept+(globalThis.__dshTavernT?.("assetPackFigureUi.2073a550") ?? "都保留，格子变回空位。"),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},
    ()=>removeFigureImage(figure.id,outfit.key,r.id,k),setError);};
  // A 动态立绘 needs confirmation before uploading a still; the final upload replaces it in one write.
  const askReplace=(r,how)=>setConfirm(how==='redraw'?{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.9a912ea5", { p0: r.label }) : ('重画「'+r.label+'」？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.4b6913fc", { p0: outfit.label }) : ('先删除「'+outfit.label+'」的这张动态立绘（连同口型和眨眼），再生成新图；新图不会动嘴、眨眼。')),confirmLabel:(globalThis.__dshTavernT?.("assetPackFigureUi.12447be5") ?? "删除并重画"),danger:true,
      onConfirm:async()=>{await removeFigureImage(figure.id,outfit.key,r.id,'sprite');openDialog('sprite',r.id,'gen');}}:
    {title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.335f4cbb", { p0: r.label }) : ('替换「'+r.label+'」？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.79194f64", { p0: outfit.label }) : ('选好的图会替换「'+outfit.label+'」的这张动态立绘，口型和眨眼随之删除；新图不会动嘴、眨眼。')),confirmLabel:(globalThis.__dshTavernT?.("common.18104edf") ?? "选择图片"),danger:true,onConfirm:()=>pickTile({k:'sprite',id:r.id,replace:true})});
  // 「删除差分…」: the confirm names what goes — the 差分 in every outfit, with the media it has there.
  const askRemoveEmotion=r=>{
    const goes=[[(globalThis.__dshTavernT?.("assetPackFigureUi.b2394240") ?? "张立绘"),o=>emotionMapped('sprite',o,o.sprite&&pack.sprites?.[o.sprite.manifestKey],r.id)],[(globalThis.__dshTavernT?.("assetPackFigureUi.bc7776ab") ?? "张头像"),o=>!!o.avatars?.[outfitImageId(o,r.id)]],[(globalThis.__dshTavernT?.("assetPackFigureUi.c0f3e750") ?? "个模型表情"),o=>!!(o.live2d?.emotionMap?.[r.id]||o.spine?.emotionMap?.[r.id])]]
      .map(([noun,has])=>[noun,list.filter(has).length]).filter(([,n])=>n).map(([noun,n])=>n+' '+noun);
    if(figure.voice?.emotionVariants?.[r.id])goes.push((globalThis.__dshTavernT?.("common.453ef847") ?? "声音设置"));
    askDelete(setConfirm,'asset-emotion',{title:(list.length>1?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.6194f413", { p0: r.label }) : ('从所有服装删除「'+r.label+'」？')):(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.c8def932", { p0: r.label }) : ('删除差分「'+r.label+'」？'))),body:(globalThis.__dshTavernT?.("assetPackFigureUi.8ab97796") ?? "从")+(list.length>1?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.f5d4c9b3", { p0: list.length }) : ('全部 '+list.length+' 套服装')):(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.5b30aa14", { p0: outfit.label }) : ('服装「'+outfit.label+'」')))+(globalThis.__dshTavernT?.("assetPackFigureUi.5df8a7e9") ?? "删除「")+r.label+'」'+(goes.length?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.913be777", { p0: goes.join('、') }) : ('，连同 '+goes.join('、'))):'')+(globalThis.__dshTavernT?.("assetPackFigureUi.432993da") ?? "；其他差分不变。"),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},
      async()=>{await figureActions.removeEmotion(r.id);if(r.id===face)setFace(rows.find(x=>x.id!==r.id)?.id||'');},setError);};
  const menuFor=outfit?(r,close,page,setPage)=>{
    const cell=faces[r.id]?.cell,state=cell?.state||'idle',k=kind,has=!!faces[r.id]?.mapped,target={packId,figureId:figure.id,outfitKey:outfit.key,kind:k,emotionId:r.id};
    const go=fn=>()=>{close();fn();},gate=genView?cellGate(k,r.id):'',dynamic=k==='sprite'&&has&&dynamicSprite(r.id);
    const item=(icon,text,onClick,extra={})=>h(MenuItem,{key:extra.key||text,danger:extra.danger,disabled:!!extra.off,title:extra.off||extra.title,onClick},h(Glyph,{name:icon}),
      h('span',{className:'ap-cell-menu-text'},h('span',null,text)),extra.hint&&h('span',{className:'ap-cell-menu-hint'},extra.hint),extra.more&&h(Glyph,{name:'chevRight'}));
    const stand=genView&&!!figureActions?.setFallback&&r.id!==outfit.defaultEmotion,standNow=standInValue(outfit,r.id),standOptions=standInOptions(outfit,rows,r.id);
    if(page==='stand')return h('div',{className:'ap-cell-menu',onKeyDown:genMenuKeys},
      h('button',{type:'button',className:'ap-menu-item ap-cell-menu-back',onClick:()=>setPage('')},h(Glyph,{name:'back'}),h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.581a0cd6", { p0: r.label }) : ('「'+r.label+'」设置回退')))),
      h('div',{className:'ap-menu-sep',role:'separator'}),
      standOptions.map(o=>h('button',{key:o.value||'none',type:'button',role:'menuitemradio','aria-checked':standNow===o.value,className:'ap-menu-item',
        onClick:go(()=>{if(standNow!==o.value)setStand(r.id,o.value);})},h('span',{className:'ap-cell-menu-text'},h('span',null,o.label)),standNow===o.value&&h('span',{className:'ap-state-check'},h(Glyph,{name:'check'})))));
    const standName=standNow?rows.find(x=>x.id===standNow)?.label||'':'';
    const head=h('div',{key:'head',className:'ap-cell-menu-head','aria-hidden':true},h('b',null,r.label));
    const noBasis=genView&&k==='sprite'&&!has&&!basis&&['idle','failed'].includes(state);
    const basisRows=noBasis?[h('p',{key:'basis',className:'ap-cell-menu-warn'},h(Glyph,{name:'warning'}),h('span',null,(globalThis.__dshTavernT?.("assetPackFigureUi.b00bcb5d") ?? "还没有设定，无法生成"))),
      importSettei&&item('upload',(globalThis.__dshTavernT?.("assetPackFigureUi.d9092195") ?? "上传设定图…"),go(()=>pickTile({k:'settei'})),{key:'settei-up'}),
      item('palette',(globalThis.__dshTavernT?.("assetPackFigureUi.76d729a7") ?? "生成设定图…"),go(()=>gen.openDialog({packId,figureId:figure.id,outfitKey:outfit.key,kind:'settei'},{mode:'gen'}))),
      setTab&&item('note',(globalThis.__dshTavernT?.("assetPackFigureUi.ce38afae") ?? "去写设定文字"),go(()=>setTab('gen'))),h('div',{key:'sep0',className:'ap-menu-sep',role:'separator'})]:[];
    // A 差分 slot takes a picture when the view does (头像 always, 立绘 unless this 差分's own 立绘 talks / blinks).
    const uploadItem=text=>!!importFigureImage&&(k==='avatar'||takes(r.id)||dynamic)&&item('upload',text,go(()=>dynamic?askReplace(r,'upload'):pickTile({k,id:r.id,replace:k==='sprite'&&has})));
    // 裁切: 头像 from this 差分's own 立绘 (empty or not); 立绘 re-frames its own still picture.
    const cropItem=!!importFigureImage&&!!ownStill(r.id)&&(k==='avatar'?item('crop',(globalThis.__dshTavernT?.("assetPackFigureUi.54838528") ?? "从立绘裁切…"),go(()=>frameStill(r,'avatar'))):has&&!dynamic&&takes(r.id)&&item('crop',(globalThis.__dshTavernT?.("assetPackFigureUi.c2b28c87") ?? "重新裁切…"),go(()=>frameStill(r,'sprite'))));
    const tail=state==='running'||state==='queued'?[]:[
      (k==='sprite'||k==='avatar')&&has&&!!removeFigureImage&&item('remove',(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.e4cb1fce", { p0: outfit.label, p1: viewNoun }) : ('只删'+outfit.label+'的这张'+viewNoun+'…')),go(()=>askRemoveImage(r,k,dynamic)),{danger:true}),
      !!figureActions?.removeEmotion&&item('remove',list.length>1?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.d9bc4252", { p0: r.label }) : ('从所有服装删除「'+r.label+'」…')):(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.6eb8e2c9", { p0: r.label }) : ('删除差分「'+r.label+'」…')),go(()=>askRemoveEmotion(r)),{key:'remove-emotion',danger:true,off:rows.length<2?(globalThis.__dshTavernT?.("assetPackFigureUi.5170eb65") ?? "至少保留一个差分"):''})].filter(Boolean);
    const standItem=stand&&item('fallback',(globalThis.__dshTavernT?.("assetPackFigureUi.debcf781") ?? "设置回退"),()=>setPage('stand'),{more:true,hint:standNow?standName:(globalThis.__dshTavernT?.("assetPackFigureUi.db9e6775") ?? "无回退")});
    const items=!genView?[]:state==='candidate'?(cell.sheet?[item('eye',(globalThis.__dshTavernT?.("assetPackFigureUi.ebd6c6e2") ?? "查看八个头像"),go(()=>gen.openSheet(cell.sheet)))]:[
        cell.error&&h('p',{key:'why',className:'ap-cell-menu-warn'},h(Glyph,{name:'warning'}),h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.8cc3a46c", { p0: cell.error }) : ('采用失败：'+cell.error)))),
        item('check',(globalThis.__dshTavernT?.("assetPackFigureUi.36545691") ?? "采用"),go(()=>runTile(()=>gen.accept(cell.job).catch(e=>{if(e?.code==='TARGET_CHANGED')gen.openSheet(target);throw e;})))),
        item('close',(globalThis.__dshTavernT?.("assetPackFigureUi.adbe2468") ?? "不要"),go(()=>runTile(()=>gen.reject(cell.job)))),item('export',(globalThis.__dshTavernT?.("common.2b9d0131") ?? "下载"),go(()=>runTile(()=>gen.download(cell.job,figure.name+'-'+outfit.label+'-'+r.label+viewNoun)))),item('reset',(globalThis.__dshTavernT?.("assetPackFigureUi.867d9168") ?? "重画…"),go(()=>openDialog(k,r.id,'redraw'))),
        item('edit',(globalThis.__dshTavernT?.("assetPackFigureUi.c4447996") ?? "改图…"),go(()=>openDialog(k,r.id,'edit'))),item('eye',(globalThis.__dshTavernT?.("common.c09b5207") ?? "查看大图"),go(()=>setBig({label:r.label,jobId:cell.job.jobId,actions:[
          {icon:'check',label:(globalThis.__dshTavernT?.("assetPackFigureUi.36545691") ?? "采用"),onClick:()=>{setBig(null);runTile(()=>gen.accept(cell.job).catch(e=>{if(e?.code==='TARGET_CHANGED')gen.openSheet(target);throw e;}));}},
          {icon:'remove',label:(globalThis.__dshTavernT?.("assetPackFigureUi.adbe2468") ?? "不要"),onClick:()=>{setBig(null);runTile(()=>gen.reject(cell.job));}},
          {icon:'export',label:(globalThis.__dshTavernT?.("common.2b9d0131") ?? "下载"),onClick:()=>runTile(()=>gen.download(cell.job,figure.name+'-'+outfit.label+'-'+r.label+viewNoun))},
          {icon:'reset',label:(globalThis.__dshTavernT?.("assetPackFigureUi.867d9168") ?? "重画…"),onClick:()=>{setBig(null);openDialog(k,r.id,'redraw');}},
          {icon:'edit',label:(globalThis.__dshTavernT?.("assetPackFigureUi.c4447996") ?? "改图…"),onClick:()=>{setBig(null);openDialog(k,r.id,'edit');}}]})))]):
      state==='running'||state==='queued'?[item('stop',state==='queued'?(globalThis.__dshTavernT?.("assetPackFigureUi.e905f50a") ?? "取消排队"):(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"),go(()=>runTile(()=>state==='queued'?gen.dequeue(target):cell.job&&gen.cancel(cell.job))),{off:cell.after?(globalThis.__dshTavernT?.("assetPackFigureUi.c73ca72e") ?? "采用前一张图后开始"):state==='running'&&!cell.job?(globalThis.__dshTavernT?.("assetPackFigureUi.a822c087") ?? "正在发送…"):''})]:
      state==='failed'?[cell.error&&h('p',{key:'why',className:'ap-cell-menu-warn'},h(Glyph,{name:'warning'}),h('span',null,cell.error)),...basisRows,
        !noBasis&&item('reset',(globalThis.__dshTavernT?.("assetPackFigureUi.117537cc") ?? "重试…"),go(()=>openDialog(k,r.id,'gen')),{off:gate}),uploadItem((globalThis.__dshTavernT?.("assetPackFigureUi.79530bc2") ?? "上传图片…")),cropItem,standItem,
        item('close',(globalThis.__dshTavernT?.("assetPackFigureUi.a045d8e3") ?? "清除这条提示"),go(()=>runTile(()=>cell.job?gen.reject(cell.job):gen.clearError(cell.key))))]:
      dynamic&&!takes(r.id)?[item('reset',(globalThis.__dshTavernT?.("assetPackFigureUi.867d9168") ?? "重画…"),go(()=>askReplace(r,'redraw'))),uploadItem((globalThis.__dshTavernT?.("assetPackFigureUi.d63db36c") ?? "替换为本地图片…"))]:
      has?[bigHash(k,r.id)&&item('eye',(globalThis.__dshTavernT?.("common.c09b5207") ?? "查看大图"),go(()=>setBig({label:r.label,hash:bigHash(k,r.id)}))),
        bigHash(k,r.id)&&item('export',(globalThis.__dshTavernT?.("common.2b9d0131") ?? "下载"),go(()=>runTile(()=>downloadPackMedia(binding,pack,bigHash(k,r.id),figure.name+'-'+outfit.label+'-'+r.label+viewNoun)))),item('reset',(globalThis.__dshTavernT?.("assetPackFigureUi.867d9168") ?? "重画…"),go(()=>openDialog(k,r.id,'redraw'))),item('edit',(globalThis.__dshTavernT?.("assetPackFigureUi.c4447996") ?? "改图…"),go(()=>openDialog(k,r.id,'edit'))),
        uploadItem((globalThis.__dshTavernT?.("assetPackFigureUi.d63db36c") ?? "替换为本地图片…")),cropItem]:
      [...basisRows,!noBasis&&item('spark',(globalThis.__dshTavernT?.("assetPackFigureUi.88422b28") ?? "生成…"),go(()=>openDialog(k,r.id,'gen')),{off:gate}),uploadItem((globalThis.__dshTavernT?.("assetPackFigureUi.79530bc2") ?? "上传图片…")),cropItem,standItem];
    const body=items.filter(Boolean);
    return h('div',{className:'ap-cell-menu',onKeyDown:genMenuKeys},head,body,tail);
  }:null;
  // a waiting picture is decided on its tile by 生图's ✕｜✓ pill (GenTileDecide), the menu's 采用 / 不要 stay.
  const decideFor=genView?(row,cell)=>h(GenTileDecide,{gen,cells:[cell],label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.28bf8467", { p0: row.label, p1: viewNoun }) : ('「'+row.label+'」新'+viewNoun)),id:row.id,run:runTile,acceptAll:acceptJobs}):null;
  const statusFor=genView?row=>{const c=faces[row.id]?.cell;return c&&c.state!=='idle'?h(GenCellStatus,{key:c.key,gen,cell:c,outfit,onDialog:mode=>openDialog(kind,row.id,mode)}):null;}:null;
  // 模型's heading button 「导入模型」 opens the shared import sheet for this outfit
  // (Live2D or Spine, whatever the files are; a model already there is replaced) and its ⋯ 「删除模型…」 removes it.
  // 立绘 / 头像 have no model import.
  const modelTools=isModelKind(kind)&&!!importModel&&!!outfit&&!pickGrid&&h('span',{className:'ap-gen-tools'},
    h(Button,{className:'ap-manage ap-gen-fill',disabled:!!upload.busy,onClick:()=>setModelOpen(true)},h(Glyph,{name:'upload'}),(globalThis.__dshTavernT?.("common.ab7e444b") ?? "导入模型")));
  if(figure.emotions?.length===1 && figure.emotions[0].label!==undefined)kindExtras.push({icon:'reset',label:(globalThis.__dshTavernT?.("assetPackFigureUi.a351f407") ?? "设为无差分"),onClick:()=>write(f=>({emotions:[{id:f.emotions[0].id}]}))});
  // 「删除模型…」 of one outfit — the 模型 heading's ⋯, the outfit tile's menu and the model preview's menu ask the same.
  const askRemoveModel=o=>askDelete(setConfirm,'asset-model',{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.290e870d", { p0: o.label }) : ('删除「'+o.label+'」的模型？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.4ea84771", { p0: o.live2d?'Live2D':'Spine' }) : ('这套服装的 '+(o.live2d?'Live2D':'Spine')+' 模型会被移除；立绘和头像保留。')),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},
    ()=>figureActions.removeModel(o.key),setError);
  const modelRemovable=o=>!!o&&!!(o.live2d||o.spine)&&!!figureActions?.removeModel;
  if(isModelKind(kind)&&modelRemovable(outfit))kindExtras.push({icon:'remove',label:(globalThis.__dshTavernT?.("assetPackFigureUi.cf24da57") ?? "删除模型"),menu:(globalThis.__dshTavernT?.("assetPackFigureUi.09a32fd8") ?? "删除模型…"),danger:true,onClick:()=>askRemoveModel(outfit)});
  const tool=h(PreviewActions,{key:(outfit?.key||'')+':'+kind+':'+picked.id,actions:viewActions,disabled:!!upload.busy});
  // deleting outfits is the 服装 grid's delete mode, entered from its heading's
  // ⋯ 「删除服装…」: tap tiles to check them, then 「删除」 asks (ConfirmDialog) and writes one commitFigure.
  const pickIn=()=>outfitSel.ids,flip=id=>outfitSel.flip(id);
  const pickedOutfits=list.filter(o=>outfitSel.ids?.has(o.key));
  const names=items=>items.map(x=>'「'+x.label+'」').join('');
  const askRemoveOutfits=chosen=>{const keys=new Set(chosen.map(o=>o.key));if(!chosen.length)return;
    askDelete(setConfirm,'asset-outfit',{title:chosen.length===1?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.3d8fc035", { p0: chosen[0].label }) : ('删除服装「'+chosen[0].label+'」？')):(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.0fcae566", { p0: chosen.length }) : ('删除 '+chosen.length+' 套服装？')),body:(chosen.length>1?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.725ba683", { p0: names(chosen) }) : (names(chosen)+' 将')):'')+(globalThis.__dshTavernT?.("common.535ac652") ?? "从素材包「")+pack.manifest.name+(globalThis.__dshTavernT?.("assetPackFigureUi.a801a884") ?? "」中删除，所有使用此人物的卡都会受影响。"),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},
      async()=>{await commitFigure(figure.id,f=>figureOutfitRemoval(f,keys));setPicking(null);},setError);};
  const deleteOutfits=()=>askRemoveOutfits(pickedOutfits);
  // An outfit tile's right click / long press (it selects the outfit first): 导入模型… (the 模型 heading's sheet, for this
  // outfit), 删除模型… and 删除服装… — the same confirmations as the heading's ⋯ and the grid's delete mode.
  const outfitMenu=(key,close,whole=true)=>{const o=list.find(x=>x.key===key);if(!o)return null;const run=fn=>()=>{close();fn();},busy=!!upload.busy;
    return h(React.Fragment,null,
      importModel&&h(MenuItem,{disabled:busy,onClick:run(()=>{setKindChoice('model');setModelOpen(true);})},(o.live2d||o.spine)?(globalThis.__dshTavernT?.("assetPackFigureUi.6bd13b51") ?? "替换模型…"):(globalThis.__dshTavernT?.("assetPackFigureUi.f10ced6f") ?? "导入模型…")),
      (modelRemovable(o)||whole)&&h('div',{className:'ap-menu-sep',role:'separator'}),
      modelRemovable(o)&&h(MenuItem,{danger:true,disabled:busy,onClick:run(()=>askRemoveModel(o))},(globalThis.__dshTavernT?.("assetPackFigureUi.09a32fd8") ?? "删除模型…")),
      whole&&h(MenuItem,{danger:true,disabled:busy,onClick:run(()=>askRemoveOutfits([o]))},(globalThis.__dshTavernT?.("assetPackFigureUi.9739a13a") ?? "删除服装…")));};
  // The model preview's own menu (模型 view with a model): 替换模型… / 删除模型… of the outfit on show.
  const modelMenu=useContextMenu({label:(globalThis.__dshTavernT?.("assetPackFigureUi.42ef632a") ?? "模型操作"),content:tab==='edit'&&isModelKind(kind)&&modelRemovable(outfit)?close=>outfitMenu(outfit.key,close,false):null});
  const pickTools=()=>h(SelectBar,{count:pickedOutfits.length,action:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true,busy:!!upload.busy,onCancel:()=>setPicking(null),onAction:deleteOutfits});
  const kindMenu=h(FigureViewMenu,{kind,isDefault:look===kind,onDefault:()=>write(()=>({appearance:kind})),extras:kindExtras,disabled:!!upload.busy});
  // Leaving the editing page (生图, 声音) or the figure ends the mode; entering focuses 取消, leaving returns to the ⋯.
  React.useEffect(()=>{setPicking(null);},[tab,figure.id]);
  const pickWas=React.useRef(null);
  React.useEffect(()=>{const grid=pickGrid,prev=pickWas.current;if(grid===prev)return;pickWas.current=grid;const root=paneRef.current;
    if(grid)root?.querySelector?.('[data-pick-grid="'+grid+'"] .ap-pick-cancel')?.focus?.({preventScroll:true});
    else if(prev)root?.querySelector?.('[data-pick-grid="'+prev+'"] .ap-sub-tools .ap-icon-button')?.focus?.({preventScroll:true});},[pickGrid]);
  // 触发策略 per outfit (r3): 蓝灯 / 绿灯 / 关闭 (灰灯). 关闭 is the outfit's own enabled flag; a lit lamp also
  // re-enables the outfit. The figure's own switch is the lamp slot by the name (figure lamps replace it, §4c).
  // r7: set from each tile's own lamp dot (OutfitLamp), for that outfit — not only the selected one.
  const setLamp=(key,mode)=>write(f=>({outfits:f.outfits.map(o=>o.key!==key?o:mode==='off'?{...o,enabled:false}:{...o,enabled:true,recall:{...(o.recall||{keywords:[]}),mode}})}));
  // Stable tile callbacks (FigureOutfitTile is memoised; the latest handlers are read through a ref).
  const tileLatest=React.useRef(null);tileLatest.current={pickOutfit,setLamp,pick,flip,outfitMenu};
  const tileStable=React.useRef(null);
  if(!tileStable.current)tileStable.current={select:k=>tileLatest.current.pickOutfit(k),lamp:(k,mode)=>tileLatest.current.setLamp(k,mode),flip:k=>tileLatest.current.flip(k),pick:(target,file)=>tileLatest.current.pick('sprite',target.defaultEmotion,file,target),
    menu:(k,close)=>tileLatest.current.outfitMenu(k,close),upload:null};
  const tileCalls=tileStable.current;
  if(!importFigureImage)tileCalls.upload=null;else if(tileCalls.upload?.disabled!==!!upload.busy)tileCalls.upload={disabled:!!upload.busy,pick:tileCalls.pick};
  const tileUpload=tileCalls.upload;
  const nameInput=h(TitleEdit,{label:(globalThis.__dshTavernT?.("assetPackFigureUi.0adc449a") ?? "人物名称"),nameKey:figure.id,value:figure.name,validate:v=>v.trim()?'':(globalThis.__dshTavernT?.("common.ca898456") ?? "名称不能为空"),onCommit:v=>write(()=>({name:v.trim()}))});
  // one lamp replaces the figure's independent enabled switch.
  // the one LampMenu, read as 「● 绿灯 ⌄」 (was the segmented LampSwitch).
  const enable=h('span',{className:'ap-figure-lamp-slot'},h(LampMenu,{label:(globalThis.__dshTavernT?.("assetPackFigureUi.31f567f7") ?? "人物灯"),named:true,mode:outfitLamp(figure),onChange:mode=>write(f=>mode==='off'?{enabled:false}:{enabled:true,recall:{...f.recall,mode}})}));
  const paneRef=React.useRef(null),[automaticReview,setAutomaticReview]=React.useState(false);
  const imageChoice=React.useRef(null);
  const removeFigure=()=>{imageChoice.current=null;askDelete(setConfirm,'asset-figure',{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.3c869a1c", { p0: figure.name }) : ('删除人物「'+figure.name+'」？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f88b197c", { p0: pack.manifest.name }) : ('从素材包「'+pack.manifest.name+'」中删除，所有使用此人物的卡都会受影响。')),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true,
    children:h(FigureImageRemoval,{binding,target:{packId:pack.manifest.id,figureId:figure.id},choice:imageChoice})},
    async()=>{const record=imageChoice.current;if(record)await binding.rpc('deleteFigureImageCharacter',{packId:pack.manifest.id,figureId:figure.id,providerId:record.providerId,characterId:record.character.id,expected:record.character});await figureActions.remove();},setError);};
  const more=(figureActions?.copy||figureActions?.remove)&&h(FigureMoreMenu,{figure,actions:figureActions,onRemove:removeFigure});
  return h('div',{ref:paneRef,className:'ap-detail-pane ap-figure-pane ap-figure-editor','data-narrow':narrow||undefined,'data-tab':tab,'data-disabled':figure.enabled===false||undefined,style:{'--figure-color':figureColor(figure)}},
    // Phone: one header only (r4) — ‹ · the name · lamp slot · × replaces the drawer's own title bar.
    narrow&&h('div',{className:'ap-fe-topbar'},onBack&&h(IconButton,{icon:'back',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.546b1b28", { p0: backLabel }) : ('返回'+backLabel+'列表')),onClick:onBack}),nameInput,enable,more,onClose&&h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),onClick:onClose})),
    narrow&&tabs,
    automaticReview&&h(AutomaticWriteReview,{binding,packId:pack.manifest.id,figureId:figure.id,onClose:()=>setAutomaticReview(false),onChanged}),
    h('div',{className:'ap-figure-stage'},
      h('div',{className:'ap-stand-wrap','data-form':kind,'data-empty':previewEmpty||undefined,'data-stand-in':standStill?true:undefined,'data-speaking':speaking||undefined,...modelMenu.target},
        modelMenu.layer,
        // While a voice plays the 差分 label stays shown; a picture without a mouth only gets this small waveform (no fake mouth).
        h('span',{className:'ap-stage-mood','data-speaking':speaking||undefined},picked.label,speaking&&!lipSynced&&h('span',{className:'ap-stage-voice','aria-hidden':true},[0,1,2].map(i=>h('i',{key:i})))),
        standStill&&h('span',{className:'ap-stage-standin'},h(Glyph,{name:'fallback'}),h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.c70cb57d", { p0: standRow.label }) : ('回退为「'+standRow.label+'」')))),
        // the preview plays the stage's idle (Live2D: the Idle group + blink/breath; Spine: the
        // emotion's loop animation), not a still pose.
        // one card for every Live2D outfit (the model swaps on its canvas, no remount); a switch
        // paints first and the model loads 120 ms later, so outfits clicked past never load.
        live?h(FigureLivePreview,{key:'live2d',source,delay:120,fit:liveFit,audio:speaking?speech.audio:null,expression:live2dExpression(liveEntry(picked.id)),motion:picked.id===outfit.defaultEmotion?'':live2dMotion(outfit.live2d.emotionMap?.[picked.id]),fallback:still,label:figure.name,interactive:true}):
          showSpine?h(spineKit.Preview,{key:'spine',source:spineSource,config:outfit.spine,animation:spineEmotionAnimation(outfit.spine,picked.id,outfit.defaultEmotion).animation,label:figure.name}):
          candidatePreview||(previewEmpty?still:h(FigureStillPreview,{key:(outfit?.key||'')+kind},still)),
        outfit&&tab==='edit'&&tool)),
    h('div',{className:'ap-figure-main'},
      figure.extensions?.['dsh.automatic-write']&&h(Button,{className:'ap-inline-link',onClick:()=>setAutomaticReview(true)},(globalThis.__dshTavernT?.("common.959a2335") ?? "自动变更…")),
      h(React.Fragment,null,
      h(ErrorBox,{error}),
      !narrow&&h('div',{className:'ap-detail-title'},nameInput,h('span',{className:'ap-title-tools'},enable,more)),
      !narrow&&tabs,
      // 「生图」 aims at the 差分 and view picked here (Live2D → 立绘); switching there switches here.
      // 「生图」 is 设定 and this outfit's 生成 records; a record picks its 差分 and view here.
      // gen-ui b5: 「生图」 is the outfits and this outfit's 差分 wall; a tile picks its 差分 in the preview.
      // the 配图 人物库 record of this figure (its 外貌, outfits' text and reference images) sits under the gen tab.
      voiceOpen?h(VoiceTab,{binding,pack,figure,rows:figureDeclaredRows(figure,pack),status:voiceStatus,preview:voicePreview,speech,commitVoice,nav}):
      tab==='gen'?h(React.Fragment,null,h(FigureGenTab,{binding,pack,figure,outfit,onOutfit:pickOutfit,write,writeOutfit,gen,identityBoard,removeFigureImage,
        settei:{upload:importSettei,remove:removeFigureImage?(figureId,outfitKey)=>removeFigureImage(figureId,outfitKey,null,'settei'):null},
        onPick:id=>{if(kind!=='sprite'&&kind!=='avatar')setKindChoice('sprite');setFace(id);},
        uploadSprite:importFigureImage&&outfit?id=>dynamicSprite(id)?askReplace(rows.find(row=>row.id===id),'upload'):pickTile({k:'sprite',id,replace:!!ownStill(id)}):null,
        // 头像 of one 差分: framed from its own 立绘 (设为头像) or from a local picture (上传头像); both open ImageFramer square.
        cropAvatar:importFigureImage&&outfit?id=>{const r=rows.find(x=>x.id===id);if(r)frameStill(r,'avatar');}:null,
        uploadAvatar:importFigureImage&&outfit?id=>pickTile({k:'avatar',id}):null,
        setFallback:figureActions?.setFallback||null})):h(React.Fragment,null,
      // r5: the basic fields get their own small heading, in the 服装 / 差分 heading's style.
      h('section',{className:'ap-fe-section is-basic','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.870aec6a") ?? "基础设定")},
      h('h4',{className:'ap-sub ap-basic-head'},(globalThis.__dshTavernT?.("assetPackFigureUi.870aec6a") ?? "基础设定"),h(Help,{text:BASIC_HELP,label:(globalThis.__dshTavernT?.("assetPackFigureUi.2f76de1b") ?? "基础设定 说明")})),
      // 触发词 (data `aliases`) is one list of the figure's other names — each
      // one both names the speaker of a line and calls the figure in (the old separate list was the same thing).
      h(FigureBasics,{figure,write})),
      h('section',{className:'ap-fe-section'+(pickIn('outfits')?' is-picking':''),'aria-label':(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装"),'data-pick-grid':'outfits',
          onKeyDown:e=>{if(e.key==='Escape'&&!e.defaultPrevented&&pickIn('outfits')){e.preventDefault();e.stopPropagation();setPicking(null);}}},
        // v3.1 r2: the 触发策略 explanation moved to the section's ? (the rows below are plain labelled properties).
        // r7: no 蓝灯 / 绿灯 / 关闭 control by the heading — each tile's lamp dot is its own control.
        // Figure select: the heading row ends with its ⋯ (「删除…」), or the delete mode's 已选 N · 取消 · 删除.
        h('h4',{className:'ap-sub ap-outfit-head'},(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装"),h('span',null,list.length),h(Help,{text:(globalThis.__dshTavernT?.("assetPackFigureUi.4968f91e") ?? "每套服装一盏灯：蓝灯始终可选，绿灯在名称或触发词命中时可选，灰灯不会换上。"),label:(globalThis.__dshTavernT?.("assetPackFigureUi.7d40e162") ?? "服装 说明")}),
          h('span',{className:'ap-sub-tools'},pickIn('outfits')?pickTools('outfits'):h(OutfitMenu,{count:list.length,disabled:!!upload.busy,onDelete:()=>setPicking({grid:'outfits',ids:new Set()})}))),
        // v3.1 r2: one add language — the grid ends with a dashed ＋ tile (no 「＋ 添加服装」 pill in the header); none in the delete mode.
        h('div',{className:'ap-outfit-faces'},
          list.length>0&&h('div',{className:'ap-outfit-radios',role:pickIn('outfits')?'group':'radiogroup','aria-label':pickIn('outfits')?(globalThis.__dshTavernT?.("assetPackFigureUi.a785121f") ?? "选择要删除的服装"):(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装")},list.map(o=>h(FigureOutfitTile,{key:o.key,binding,pack,figure,outfit:o,selected:o.key===outfit?.key,onSelect:tileCalls.select,
            picking:!!pickIn('outfits'),checked:!!pickIn('outfits')?.has(o.key),onFlip:tileCalls.flip,onLamp:tileCalls.lamp,upload:tileUpload,menuFor:tileCalls.menu}))),
          !pickIn('outfits')&&h('span',{className:'ap-outfit-cell'},h('button',{type:'button',className:'ap-outfit-add','aria-label':(globalThis.__dshTavernT?.("assetPackFigureUi.f0ec85b3") ?? "添加服装"),title:(globalThis.__dshTavernT?.("assetPackFigureUi.f0ec85b3") ?? "添加服装"),onClick:addOutfit},h('span',{className:'ap-outfit-art'},h(Glyph,{name:'plus'}))))),
        // r7: the selected outfit's 触发词 are their own inline row under the tiles — 「触发词」, the chips,
        // a dashed ＋ (the figure 触发词 row's language). Outfit polish: the block is the selected outfit's whole detail —
        // 服装名 (edited in place; replaces 重命名), 使用情景, 触发词 (figure select: no action line; hidden in the delete mode).
        !pickIn('outfits')&&outfit&&h(InlineGrid,{key:'props:'+outfit.key,className:'ap-outfit-props',columns:1,pencil:true,label:(globalThis.__dshTavernT?.("assetPackFigureUi.2b049132") ?? "所选服装设置")},
          h(InlineField,{key:'name:'+outfit.key,kind:'text',label:(globalThis.__dshTavernT?.("common.0d08863a") ?? "服装名"),controlLabel:(globalThis.__dshTavernT?.("assetPackFigureUi.1febed63") ?? "服装名称"),className:'is-outfit-name',controlRef:outfitNameRef,autoEdit:outfit.key===nameFocus,value:outfit.label||'',placeholder:(globalThis.__dshTavernT?.("common.35563060") ?? "未命名"),
            validate:v=>v.trim()?'':(globalThis.__dshTavernT?.("assetPackFigureUi.ff40ee11") ?? "请填写服装名称"),onCommit:v=>writeOutfit(o=>({...o,label:v.trim()}))}),
          // 「使用情景」 before 触发词 — when the director should switch to this outfit.
          h(InlineField,{key:'usage:'+outfit.key,kind:'text',multiline:true,label:(globalThis.__dshTavernT?.("common.d138b18c") ?? "使用情景"),controlLabel:(globalThis.__dshTavernT?.("assetPackFigureUi.3a56712b") ?? "服装使用情景"),help:h(Help,{text:OUTFIT_USAGE_HELP,label:(globalThis.__dshTavernT?.("assetPackFigureUi.97cc7ac1") ?? "服装使用情景 说明")}),className:'is-usage',hideEmpty:true,
            value:outfit.guidance||'',placeholder:(globalThis.__dshTavernT?.("assetPackFigureUi.9e58b5b6") ?? "例：在中转站工作时"),maxLength:80,validate:v=>[...v].length<=80?'':(globalThis.__dshTavernT?.("assetPackFigureUi.98f806b0") ?? "使用情景最多 80 字"),
            onCommit:v=>writeOutfit(o=>{const next={...o};if(v)next.guidance=v;else delete next.guidance;return next;})}),
          remarkField({key:'remark:'+outfit.key,value:outfit.remark,controlLabel:(globalThis.__dshTavernT?.("assetPackFigureUi.be99c42e") ?? "服装备注"),className:'is-remark',onCommit:v=>writeOutfit(o=>withRemark(o,v))}),
          h(InlineField,{key:'words:'+outfit.key,kind:'chips',label:(globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"),controlLabel:(globalThis.__dshTavernT?.("assetPackFigureUi.0903d77a") ?? "服装触发词"),className:'is-words',value:shownWords,split:outfitRepeat.split,validate:outfitRepeat.validate,
            // the candidates are the outfit trigger words already used in this pack.
            suggest:entryWordCandidates(pack,'figures',a=>(a.outfits||[]).flatMap(o=>o.recall?.keywords||[])),
            onCommit:shown=>writeOutfit(o=>{const base=o.recall||{mode:'keyword',keywords:[]},keywords=[...hidden,...shown.filter(w=>!hidden.includes(w))],synonyms=Object.fromEntries(Object.entries(base.synonyms||{}).filter(([k])=>keywords.includes(k)));const next={...base,keywords};if(Object.keys(synonyms).length)next.synonyms=synonyms;else delete next.synonyms;return {...o,recall:next};})}))),
      h(FigureEmotions,{binding,pack,figure,outfit,manifest,rows,faces,selected:picked.id,onSelect:setFace,write,writeOutfit,upload,pick:importFigureImage&&outfit&&(kind!=='sprite'||canSprite)?pick:null,layered:!!importFigureImage&&!!outfit?.sprite&&!canSprite,onGen,kind,setKind:setKindChoice,kindMenu,genTools:genTools||modelTools,notices:genNotices,menuFor,statusFor,decideFor,createCustom:importFigureImage&&outfit?(row,file)=>importFigureImage(figure.id,outfit.key,row.id,file,'sprite',{customEmotion:row}):null,
        addExisting:importFigureImage&&outfit&&canSprite?(id,file)=>importFigureImage(figure.id,outfit.key,id,file,'sprite'):null,
        onFallback:figureActions?.setFallback&&outfit?(id,on,use)=>{setError('');return figureActions.setFallback(outfit.key,id,on,use).catch(e=>setError(errorText(e)));}:null,
        // the open 差分's 同义图片 (立绘 view): an upload joins its pool, a 头像 upload names one picture of it.
        poolFor:outfit?.sprite?.imagePools?r=>poolParts({binding,pack,figure,outfit,manifest,state:r,writeOutfit,ask:setConfirm,
          upload:importFigureImage&&takes(r.id)?file=>pick('sprite',r.id,file):null,uploadAvatar:importFigureImage?(file,imageId)=>pick('avatar',r.id,file,outfit,{imageId}):null}):null,
        aimNew:outfit?(id,label,generate=true)=>write(f=>({emotions:label?[...(f.emotions||[]),{id,label}]:f.emotions})).then(r=>{if(r&&generate&&onGen)openDialog('sprite',id,'gen');return r;}):null}),
      )),
      tileInput,bigView,voicePreview.dialog,
      framing&&h(Modal,{title:framing.kind==='avatar'?(globalThis.__dshTavernT?.("assetPackFigureUi.88e8f815") ?? "调整头像"):(globalThis.__dshTavernT?.("assetPackFigureUi.87a52b7a") ?? "调整立绘"),className:'ap-framer-modal',closable:false,onClose:()=>setFraming(null)},h(ImageFramer,{key:framing.file.name+framing.file.size,file:framing.file,square:framing.kind==='avatar',start:framing.start||null,onCancel:()=>setFraming(null),onDone:finishFraming})),
      spineOpen&&outfit&&h(SpineDialog,{key:outfit.key,binding,pack,figure,outfit,onClose:()=>setSpineOpen(false),
        onSave:result=>importFigureSpine(figure.id,outfit.key,result).then(r=>{setKindChoice('model');return r;})}),
      modelOpen&&outfit&&h(ModelImportSheet,{key:outfit.key,binding,pack,fixed:{figureId:figure.id,outfitKey:outfit.key},onClose:()=>setModelOpen(false),
        onImport:result=>importModel(result).then(r=>{setKindChoice('model');return r;})}),
      confirm&&h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(null)})));
}
// The 生图 tab's 设定 text is the figure's 配图 人物库 record itself (registerImageLibrary records, schema 4): the person's
// fields, shared by every outfit, and the selected outfit's fields. Every edit writes that record, never a copy in the pack;
// the record a write was read from goes with it (useFigureLook). What 生图 sends is assembled from these same fields.
// The figure's 设定图 stay in its pack: 配图 reads them from there by the record's link (ADR 0012), the record holds no copy.
// Labels as the 配图 人物库 names them; each hint says what to write and which pictures use it (lib/index.js characterTags,
// pushOutfit; asset generation: appearanceFromImageCharacter).
const IMAGE_TRAIT_FIELDS=[['face',(globalThis.__dshTavernT?.("assetPackFigureUi.4faac7e8") ?? "五官外貌")],['bodySFW',(globalThis.__dshTavernT?.("assetPackFigureUi.2f17c4f6") ?? "上半身SFW")],['lowerSFW',(globalThis.__dshTavernT?.("assetPackFigureUi.57455f15") ?? "下半身SFW")],['feature',(globalThis.__dshTavernT?.("assetPackFigureUi.db7fcf6e") ?? "性格气质")],['faceBack',(globalThis.__dshTavernT?.("assetPackFigureUi.461a4d26") ?? "五官外貌背面")],['bodySFWBack',(globalThis.__dshTavernT?.("assetPackFigureUi.c48170ba") ?? "上半身SFW背面")],['lowerSFWBack',(globalThis.__dshTavernT?.("assetPackFigureUi.2de5747e") ?? "下半身SFW背面")],
  ['bodyNSFW',(globalThis.__dshTavernT?.("assetPackFigureUi.b0939139") ?? "上半身NSFW")],['bodyNSFWBack',(globalThis.__dshTavernT?.("assetPackFigureUi.7595f0a7") ?? "上半身NSFW背面")],['lowerNSFW',(globalThis.__dshTavernT?.("assetPackFigureUi.9c6e24b1") ?? "下半身NSFW")],['lowerNSFWBack',(globalThis.__dshTavernT?.("assetPackFigureUi.b5f02591") ?? "下半身NSFW背面")],['negative',(globalThis.__dshTavernT?.("assetPackFigureUi.1814334f") ?? "负面")]];
const IMAGE_OUTFIT_FIELDS=[['upper',(globalThis.__dshTavernT?.("assetPackFigureUi.0a357685") ?? "上衣")],['lower',(globalThis.__dshTavernT?.("assetPackFigureUi.84a3ea04") ?? "下装")],['shoes',(globalThis.__dshTavernT?.("assetPackFigureUi.8e486741") ?? "鞋袜")],['accessory',(globalThis.__dshTavernT?.("assetPackFigureUi.004efa60") ?? "配饰")],['full',(globalThis.__dshTavernT?.("assetPackFigureUi.f0e2bbba") ?? "整体")],['back',(globalThis.__dshTavernT?.("assetPackFigureUi.2d9ca5c2") ?? "背面")],['negative',(globalThis.__dshTavernT?.("assetPackFigureUi.1814334f") ?? "负面")]];
// Rows always shown (the ones every 设定图 and 立绘 uses); the rest wait as 「＋ 名称」 chips until written.
// Not offered here: 性格气质 is no appearance; 配饰 and 整体 go into 上衣 / 下装 and show only while
// an older record still has text in them.
const GEN_HIDDEN=new Set(['t.feature']),GEN_LEGACY=new Set(['o.accessory','o.full']);
const IMAGE_TRAIT_SHOWN=['face','bodySFW','lowerSFW'],IMAGE_OUTFIT_SHOWN=['upper','lower','shoes','accessory','full'];
const IMAGE_TRAIT_HINTS={face:(globalThis.__dshTavernT?.("assetPackFigureUi.8fcc2845") ?? "发色发型、瞳色、脸型、肤色、年龄感。看得到脸的图都用"),bodySFW:(globalThis.__dshTavernT?.("assetPackFigureUi.9bd36b36") ?? "穿着衣服时上半身的体型、肩宽、胸部轮廓，不写衣服。上半身入镜时用"),
  lowerSFW:(globalThis.__dshTavernT?.("assetPackFigureUi.5b281c2a") ?? "穿着衣服时的腿型、身高感，不写衣服。全身入镜时用"),feature:(globalThis.__dshTavernT?.("assetPackFigureUi.9fd6778e") ?? "冷淡、温柔…只用来挑表情动作，不写进生图提示词"),
  faceBack:(globalThis.__dshTavernT?.("assetPackFigureUi.c099ff22") ?? "背面看到的发型、后颈，不写眼鼻嘴。背影图代替五官外貌"),bodySFWBack:(globalThis.__dshTavernT?.("assetPackFigureUi.245b7fdb") ?? "背面的肩背、腰线，不写衣服。背影图用"),lowerSFWBack:(globalThis.__dshTavernT?.("assetPackFigureUi.66c6db78") ?? "背面的臀腿轮廓。背影全身图用"),
  bodyNSFW:(globalThis.__dshTavernT?.("assetPackFigureUi.9146e6af") ?? "脱掉衣服才看得到的上半身细节。只用于裸露的画面"),bodyNSFWBack:(globalThis.__dshTavernT?.("assetPackFigureUi.374d39c5") ?? "裸露背面：背部线条、肩胛骨。只用于裸露的背影"),lowerNSFW:(globalThis.__dshTavernT?.("assetPackFigureUi.edd90a60") ?? "脱掉衣服才看得到的下半身细节。只用于裸露的画面"),
  lowerNSFWBack:(globalThis.__dshTavernT?.("assetPackFigureUi.9d35d9b3") ?? "裸露背面的下半身。只用于裸露的背影"),negative:(globalThis.__dshTavernT?.("assetPackFigureUi.a7b2b8d6") ?? "这个人身上不该出现的东西，如眼镜、胡子；不写年龄体型")};
const IMAGE_OUTFIT_HINTS={upper:(globalThis.__dshTavernT?.("assetPackFigureUi.b3e1f9d2") ?? "腰以上穿戴的，含帽子、发饰、眼镜、项链、工牌；连衣裙写上身部分。近景也用"),lower:(globalThis.__dshTavernT?.("assetPackFigureUi.fa45572c") ?? "裙、裤、腰带；连衣裙写裙摆部分。全身入镜时用"),shoes:(globalThis.__dshTavernT?.("assetPackFigureUi.5ccb988f") ?? "鞋和袜。全身入镜时用"),
  accessory:(globalThis.__dshTavernT?.("assetPackFigureUi.d74eebe8") ?? "领带、工牌、眼镜、发饰、包。近景也用"),full:(globalThis.__dshTavernT?.("assetPackFigureUi.2906142b") ?? "一句话概括，如「西装三件套」「水手服」。按标签写法生图、又写了上衣下装时不用"),
  back:(globalThis.__dshTavernT?.("assetPackFigureUi.c214da24") ?? "画背影时补充背后才看得到的：后背开口、系带、背后的蝴蝶结。不要整套重抄"),negative:(globalThis.__dshTavernT?.("assetPackFigureUi.29ff5985") ?? "这套衣服不该出现的东西")};
const IMAGE_LOOK_HELP=(globalThis.__dshTavernT?.("assetPackFigureUi.d84fc4fe") ?? "这里的文字就是配图插件人物库里这个人物的记录，两边改的是同一份。生成设定图、立绘和场景配图都从这里组装：人物的字段每套服装共用，服装的字段只属于这一套。");
function GenLookFields({c}) {
  const {look,outfit}=c,record=look.record,[error,setError]=React.useState('');
  const save=(label,patch)=>{setError('');return inlineWrite(look.write(patch),e=>setError(targetSaveError(patch.outfits && outfit.label,label+'：'+(e?.code==='REVISION_CONFLICT'?(globalThis.__dshTavernT?.("assetPackFigureUi.42e8220b") ?? "配图人物库刚在别处改过，请再改一次"):errorText(e)))));};
  if(!look.status)return h(Loading,null);
  if(look.status==='unavailable')return h(HintLine,{text:(globalThis.__dshTavernT?.("assetPackFigureUi.9fe373ba") ?? "启用配图插件后，可在这里写外貌和服装")});
  if(!record)return h(HintLine,{text:(globalThis.__dshTavernT?.("assetPackFigureUi.7836a580") ?? "这个人物还没有配图人物库记录"),action:look.libraries.length===1?(globalThis.__dshTavernT?.("assetPackFigureUi.d70e955c") ?? "新建记录"):undefined,onAction:()=>look.link().catch(e=>setError(errorText(e)))});
  const own=record.outfits.find(o=>o.id===outfit.key);
  const field=(group,[key,label],shown,hints,value,write)=>h(InlineField,{key:group+key,kind:'text',multiline:true,wide:true,label,controlLabel:(group==='o'?(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装"):(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"))+label,hideEmpty:!shown.includes(key),
    maxLength:8000,placeholder:hints[key],value:value||'',onCommit:write});
  return h('div',{className:'ap-gw-look'},h(ErrorBox,{error}),
    h('h5',{className:'ap-gw-subhead'},(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),h('span',{className:'ap-gw-subnote'},(globalThis.__dshTavernT?.("assetPackFigureUi.8c476a9f") ?? "每套服装共用")),h(Help,{text:IMAGE_LOOK_HELP,label:(globalThis.__dshTavernT?.("assetPackFigureUi.1e178651") ?? "生图文字 说明")})),
    h(InlineGrid,{label:(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),pencil:true},IMAGE_TRAIT_FIELDS.filter(f=>!GEN_HIDDEN.has('t.'+f[0])).map(f=>field('t',f,IMAGE_TRAIT_SHOWN,IMAGE_TRAIT_HINTS,record.traits?.[f[0]],v=>save((globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.3a193703", { p0: f[1] }) : ('保存'+f[1])),{traits:{[f[0]]:v}})))),
    h('h5',{className:'ap-gw-subhead'},(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.0d6d2357", { p0: outfit.label }) : ('「'+outfit.label+'」的衣服'))),
    h(InlineGrid,{key:'outfit:'+outfit.key,pencil:true,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.0d6d2357", { p0: outfit.label }) : ('「'+outfit.label+'」的衣服'))},IMAGE_OUTFIT_FIELDS.filter(f=>!GEN_LEGACY.has('o.'+f[0])||String(own?.[f[0]]||'').trim()).map(f=>field('o',f,IMAGE_OUTFIT_SHOWN,IMAGE_OUTFIT_HINTS,own?.[f[0]],
      v=>save((globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.3a193703", { p0: f[1] }) : ('保存'+f[1])),{outfits:[{id:outfit.key,[f[0]]:v,...(own?{}:{name:outfit.label})}]})))));
}
