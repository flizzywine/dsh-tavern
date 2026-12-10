// one atomic image publication builder, shared by UI and workbench.
const assetImagePublication = (() => {
  const jsonBytes=value=>new TextEncoder().encode(JSON.stringify(value));
  async function closure(image) {
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',image.bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
    return {hash,blobs:{[hash]:image.descriptor},files:new Map([['media/'+hash+'.'+image.descriptor.ext,image.bytes]])};
  }
  function publish(snapshot,media,patch={}) {return {packId:snapshot.manifest.id,expectedRevision:snapshot.revision,patch:{...patch,blobs:{...snapshot.manifest.blobs,...media.blobs}},fileUpdates:media.files};}
  function create({emotionState,newResourceKey}) {
function simpleSpriteImages(outfit,manifest) {
  if(outfit?.sprite?.imagePools)return null;
  if(!outfit?.sprite||!manifest||manifest.mouthAtlas||manifest.mouthSets)return null;
  const images={};
  for(const [id,state] of Object.entries(manifest.emotions||{})){
    const view=state.stage,hash=outfit.sprite.assets?.[view?.src||state.src];
    if(!hash||state.portrait||view?.mouth||view?.mouthByFrame||view?.blink)return null;
    if(view&&(!Number.isFinite(view.width)||!Number.isFinite(view.height)))return null;
    images[id]={hash,...(view?{width:view.width,height:view.height}:{})};
  }
  return images;
}
// one 差分 state that is a single still (the read view of any sprite
// kind): no mouth, blink or separate portrait. Same rule as the backend's staticSpriteState.
function spriteStateStatic(state) {
  const v=state?.stage;
  return !!state&&!state.portrait&&state.mouthSet===undefined&&!Object.keys(state.mouthFrames||{}).length&&
    !v?.mouth&&!v?.mouthByFrame&&!v?.blink&&!Object.keys(v?.mouthFrames||{}).length;
}
// Whether this 差分's 立绘 can take one picture (upload or a generated candidate): an outfit without a 立绘, a simple
// sprite, or — in a layered / lip-synced sprite — a 差分 that is missing or is itself one still. Its animated states keep
// their structure.
function spriteSlotTakesStill(outfit,manifest,id) {
  if(outfit?.sprite?.imagePools)return true;
  if(!outfit?.sprite||simpleSpriteImages(outfit,manifest))return true;
  if(!manifest)return false;
  const state=emotionState(outfit,manifest,id);
  return !state||spriteStateStatic(state);
}
// The resource paths a sprite manifest references (the library's spriteResourcePaths): an outfit's `sprite.assets` must
// map exactly these.
function spriteManifestPaths(value) {
  const paths=new Set();
  const walk=item=>{if(item&&typeof item==='object')for(const [key,v] of Object.entries(item)){
    if(['src','mouthOcclusionMask'].includes(key))paths.add(v);
    else if(key==='blink'){paths.add(v.closed);if(v.half)paths.add(v.half);}
    else walk(v);}};
  walk(value);return [...paths];
}
// Put one still into a sprite that this page cannot rewrite whole (layered, lip-synced): only this 差分's entry
// changes — a layered manifest gets a stage-only state, a flat one a `src` — and the
// outfit's asset map follows the manifest's paths exactly. Every other state keeps its structure. Throws when the 差分's
// own state is animated (spriteSlotTakesStill is false).
function addSpriteStill(outfit,manifest,id,image,replace=false) {
  const own=manifest?.emotions?.[id],stateView=emotionState(outfit,manifest,id);
  if(!replace&&stateView&&!spriteStateStatic(stateView))throw new Error('这个差分是动态立绘（会动嘴、眨眼），不能换成单张图：先删除这张立绘');
  if(!own&&Object.keys(manifest.emotions||{}).length>=256)throw new Error('这套立绘的差分已满（最多 256 个）');
  const assets={...(outfit.sprite.assets||{})};let src='emotions/'+id+'/'+image.hash.slice(0,12)+'.png';
  for(let n=2;Object.hasOwn(assets,src)&&assets[src]!==image.hash;n++)src='emotions/'+id+'/'+image.hash.slice(0,12)+'-'+n+'.png';
  const entry=manifest.kind==='static-sprites'?{src}:{stage:{src,width:image.width,height:image.height}};
  const next={...manifest,emotions:{...manifest.emotions,[id]:entry}};
  if(replace)pruneUnusedMouths(next,next.emotions);
  assets[src]=image.hash;pruneSpriteAssets(next,assets);
  const sprite={...outfit.sprite,assets};
  for(const key of ['avatarCrop','avatarCropAuto','anatomy']){if(!sprite[key])continue;const rest={...sprite[key]};delete rest[id];if(Object.keys(rest).length)sprite[key]=rest;else delete sprite[key];}
  return {manifest:next,outfit:{...outfit,sprite}};
}
function pruneUnusedMouths(manifest,images) {
  const entries=Object.values(images),sets=new Set(entries.map(entry=>entry.mouthSet));
  if(manifest.mouthSets){
    manifest.mouthSets=Object.fromEntries(Object.entries(manifest.mouthSets).filter(([key])=>sets.has(key)));
    if(!Object.keys(manifest.mouthSets).length)delete manifest.mouthSets;
  }
  if(!entries.some(entry=>entry.mouthSet===undefined&&!spriteStateStatic(entry)))delete manifest.mouthAtlas;
}
function pruneSpriteAssets(manifest,assets) {
  const used=new Set(spriteManifestPaths(manifest));
  for(const path of Object.keys(assets))if(!used.has(path))delete assets[path];
}
function clearReplacedImageExtras(outfit,id) {
  const sprite=outfit.sprite;
  for(const [owner,key] of [[outfit,'avatars'],[sprite,'avatarCrop'],[sprite,'avatarCropAuto'],[sprite,'anatomy'],[sprite,'videos']]){
    if(!owner[key])continue;
    const next={...owner[key]};delete next[id];
    if(key==='videos')for(const [image,video] of Object.entries(next))if(Object.hasOwn(video.into||{},id)){
      const into={...video.into};delete into[id];next[image]={...video};
      if(Object.keys(into).length)next[image].into=into;else delete next[image].into;
    }
    if(Object.keys(next).length)owner[key]=next;else delete owner[key];
  }
}
// 「删除这张立绘…」 of one 差分 in one outfit, for every sprite kind — a plain
// one or a talking / blinking one. Only that 差分's entry leaves the manifest (with its mouth frames, blink patches and
// portrait; a mouth set nobody else uses goes too, as in the service's removeFigureEmotion); the outfit's
// asset map follows the manifest's paths and its measurements of that 差分 go. → null (nothing there),
// {manifest:null, outfit} (it was the last one: the outfit loses its 立绘) or {manifest, outfit}.
function removeSpriteEmotion(outfit,manifest,id) {
  // an image pool loses its shown picture (with its mouths, blink and measurements); the last one leaves the 差分 without a 立绘
  // (a head shot keyed by the 差分 stays), and the outfit's last one leaves the outfit without one, as in a one-picture sprite.
  if(outfit?.sprite?.imagePools){
    const pool=outfit.sprite.imagePools[id];if(!pool)return null;
    const gone=pool.defaultImageId,imageIds=pool.imageIds.filter(image=>image!==gone),pools={...outfit.sprite.imagePools};
    if(imageIds.length)pools[id]={imageIds,defaultImageId:imageIds[0]};else delete pools[id];
    if(!Object.keys(pools).length){const rest={...outfit};delete rest.sprite;delete rest.defaultEmotion;return {manifest:null,outfit:rest};}
    const next=JSON.parse(JSON.stringify(manifest)),sprite={...outfit.sprite,imagePools:pools};
    if(!Object.values(pools).some(p=>p.imageIds.includes(gone)))delete next.images[gone];
    const entries=Object.values(next.images),sets=new Set(entries.map(entry=>entry.mouthSet).filter(key=>key!==undefined));
    if(next.mouthSets)for(const key of Object.keys(next.mouthSets))if(!sets.has(key))delete next.mouthSets[key];
    if(next.mouthSets&&!Object.keys(next.mouthSets).length)delete next.mouthSets;
    if(next.mouthAtlas&&entries.every(entry=>entry.mouthSet!==undefined))delete next.mouthAtlas;
    const used=new Set(spriteManifestPaths(next));sprite.assets=Object.fromEntries(Object.entries(outfit.sprite.assets||{}).filter(([path])=>used.has(path)));
    for(const key of ['avatarCrop','avatarCropAuto','anatomy']){if(!sprite[key])continue;const rest={...sprite[key]};delete rest[gone];if(Object.keys(rest).length)sprite[key]=rest;else delete sprite[key];}
    const result={...outfit,sprite};
    if(gone!==id&&result.avatars?.[gone]){result.avatars={...result.avatars};delete result.avatars[gone];if(!Object.keys(result.avatars).length)delete result.avatars;}
    if(!pools[result.defaultEmotion])result.defaultEmotion=Object.keys(pools)[0];
    return {manifest:next,outfit:result};
  }
  if(!outfit?.sprite||!manifest?.emotions||!Object.hasOwn(manifest.emotions,id))return null;
  const next=JSON.parse(JSON.stringify(manifest));delete next.emotions[id];
  const entries=Object.values(next.emotions);
  if(!entries.length){const rest={...outfit};delete rest.sprite;return {manifest:null,outfit:rest};}
  const sets=new Set(entries.map(entry=>entry.mouthSet).filter(key=>key!==undefined));
  if(next.mouthSets)for(const key of Object.keys(next.mouthSets))if(!sets.has(key))delete next.mouthSets[key];
  if(next.mouthSets&&!Object.keys(next.mouthSets).length)delete next.mouthSets;
  if(next.mouthAtlas&&entries.every(entry=>entry.mouthSet!==undefined))delete next.mouthAtlas;
  const used=new Set(spriteManifestPaths(next)),sprite={...outfit.sprite,assets:Object.fromEntries(Object.entries(outfit.sprite.assets||{}).filter(([path])=>used.has(path)))};
  for(const key of ['avatarCrop','avatarCropAuto','anatomy']){if(!sprite[key])continue;const rest={...sprite[key]};delete rest[id];if(Object.keys(rest).length)sprite[key]=rest;else delete sprite[key];}
  return {manifest:next,outfit:{...outfit,sprite}};
}
// a single own-image dictionary; no state pools or implicit duplicate calm slot.
function ownSpriteDefinition(images,name,flat=false){
  const assets={},emotions={};
  for(const [id,image] of Object.entries(images)){
    const src='emotions/'+id+'/stage.png';assets[src]=image.hash;
    emotions[id]=flat?{src}:{stage:{src,width:image.width,height:image.height}};
  }
  return {assets,manifest:flat?{version:1,kind:'static-sprites',emotions}:{version:2,kind:'layered-static-sprites',character:{id:'figure',name},closedBehavior:'restore-base',emotions}};
}
// A rewritten sprite keeps per-state calibration only for states whose image did not change.
function replaceOutfitSprite(outfit,sprite,images,changed) {
  const keep=map=>{if(!map)return undefined;const next=Object.fromEntries(Object.entries(map).filter(([id])=>Object.hasOwn(images,id)&&id!==changed));return Object.keys(next).length?next:undefined;};
  const next={manifestKey:sprite.manifestKey,assets:sprite.assets};
  for(const key of ['avatarCrop','avatarCropAuto','anatomy']){const value=keep(outfit.sprite?.[key]);if(value)next[key]=value;}
  return {...outfit,sprite:next};
}

    async function figure({snapshot:c,figureId,outfitKey,emotion,kind,image,media,customEmotion,imageId,replace=false,auto:autoPatch=async()=>({})}) {
      const packId=c.manifest.id;
        const figure=c.figures[figureId],outfit=figure?.outfits.find(o=>o.key===outfitKey);
        if(!outfit)throw new Error('服装已被删除，请重新载入');
        const original=outfit.sprite&&c.sprites[outfit.sprite.manifestKey],images=outfit.sprite?simpleSpriteImages(outfit,original):{};
        // a layered / lip-synced 立绘 takes a still into a
        // missing (or still) 差分 — only that entry changes (addSpriteStill); its animated states are never rewritten.
        if(kind==='sprite'&&!replace&&!images&&!(original&&spriteSlotTakesStill(outfit,original,emotion)))throw new Error('这个差分是动态立绘（会动嘴、眨眼），不能直接替换：先删除这张立绘，再生成或上传');
        let next,manifest,spriteKey,spriteFile;
        // a new head replaces the shown picture's head; in an image pool heads are keyed by image, else by 差分
        if(kind==='avatar')next={...outfit,avatars:{...(outfit.avatars||{}),[imageId||outfit.sprite?.imagePools?.[emotion]?.defaultImageId||emotion]:media.hash}};
        else if(figure.schemaVersion===2){
          const binding=outfit.sprite||{manifestKey:newResourceKey('sprite'),assets:{},imagePools:{}};
          const pool=binding.imagePools[emotion],oldId=imageId||pool?.defaultImageId;
          if(imageId&&!pool?.imageIds.includes(imageId))throw new Error("Selected image is no longer an active candidate");
          if(!customEmotion&&!figure.emotions.some(row=>row.id===emotion))throw new Error('请先创建差分');
          if(replace&&!pool)throw new Error('这张预览图已被删除，请重新载入');
          const key=newResourceKey('im'),id=replace?pool.defaultImageId:key,src='images/'+key+'.'+image.descriptor.ext;
          manifest={...(original||{kind:'static-sprites',version:2}),images:{...original?.images}};
          next={...outfit,sprite:{...binding,assets:{...binding.assets,[src]:media.hash},imagePools:{...binding.imagePools}}};
          if(!original)next.defaultEmotion=emotion;
          manifest.images[id]=manifest.kind==='static-sprites'?{src}:{stage:{src,width:image.width,height:image.height}};
          if(replace){
            pruneUnusedMouths(manifest,manifest.images);
            pruneSpriteAssets(manifest,next.sprite.assets);
            clearReplacedImageExtras(next,id);
          }else next.sprite.imagePools[emotion]={imageIds:[...(pool?.imageIds||[]),id],defaultImageId:oldId||id};
          spriteKey=binding.manifestKey;
        }
        else if(!images){
          const made=addSpriteStill(outfit,original,emotion,{hash:media.hash,width:image.width,height:image.height},replace);
          spriteKey=outfit.sprite.manifestKey;manifest=made.manifest;next=made.outfit;
        }
        else{
          const values={...images,[emotion]:{hash:media.hash,width:image.width,height:image.height}},made=ownSpriteDefinition(values,figure.name,original?.kind==='static-sprites');
          spriteKey=outfit.sprite?.manifestKey||newResourceKey('sprite');manifest=made.manifest;
          next=replaceOutfitSprite(outfit,{manifestKey:spriteKey,assets:made.assets},values,emotion);
        }
        if(manifest){
          if(replace&&figure.schemaVersion!==2)clearReplacedImageExtras(next,emotion);
          if(original&&Object.values(c.figures).some(f=>f.outfits.some(o=>o!==outfit&&o.sprite?.manifestKey===spriteKey))){
            spriteKey=newResourceKey('sprite');next.sprite.manifestKey=spriteKey;
          }
          spriteFile=c.manifest.sprites[spriteKey]||'sprites/'+spriteKey+'/manifest.json';
          media.files.set(spriteFile,jsonBytes(manifest));
        }
        const outfits=figure.outfits.map(o=>o.key===outfitKey?next:o),future={...c,manifest:{...c.manifest,blobs:{...c.manifest.blobs,...media.blobs}},sprites:{...c.sprites,...(manifest?{[spriteKey]:manifest}:{})}};
        const auto=await autoPatch(future,figure,{...figure,outfits},{hash:media.hash,sprite:kind==='sprite',autoColor:image.autoColor,bytes:image.bytes,mime:image.descriptor.mime});
        const updated={...figure,...auto,outfits,...(customEmotion?{emotions:[...(figure.emotions||[]),customEmotion]}:{})};
        media.files.set('figures/'+figureId+'.json',jsonBytes(updated));
        return {packId,expectedRevision:c.revision,patch:{blobs:future.manifest.blobs,...(manifest?{sprites:{...c.manifest.sprites,[spriteKey]:spriteFile}}:{})},fileUpdates:media.files};
    }
    return {figure,simpleSpriteImages,spriteStateStatic,spriteSlotTakesStill,spriteManifestPaths,addSpriteStill,removeSpriteEmotion,ownSpriteDefinition,replaceOutfitSprite};
  }
  return {create,closure,publish,jsonBytes};
})();
if(typeof window === 'undefined' && typeof module !== 'undefined' && module.exports) module.exports=assetImagePublication;
