  // pack entries in the shared two-column pack modal (proposal §9) — left rows (EntryItem),
  // right detail (EntryDetail) with autosaved rows. Every write goes through PackModal's serialized commit() (patchPack, CAS).
  const ENTRY_TIMES={day:(globalThis.__dshTavernT?.("common.9dd6c2d4") ?? "白天"),dusk:(globalThis.__dshTavernT?.("common.22697b86") ?? "黄昏"),night:(globalThis.__dshTavernT?.("common.640265ca") ?? "夜晚")};
  const AUDIO_KINDS=['music','sfx','ambience'];
  // 备注 is the owner's and the card AI's free text (`remark`) on every entry,
  // figure and outfit — sources, ids, to-dos. Never sent to the director; one multi-line row right after the director-facing
  // text (使用情景 / 人物介绍 / 正文). Written through the editor's usual pack write; empty removes the key.
  const REMARK_HELP=(globalThis.__dshTavernT?.("assetPackEntryUi.e2f0603f") ?? "只给你和改卡 AI 看，导演看不到");
  // 使用情景 is the player's word for directorNote, the same name and meaning as an outfit's 使用情景.
  const NOTE_LABEL=(globalThis.__dshTavernT?.("common.d138b18c") ?? "使用情景"),NOTE_PLACEHOLDER=(globalThis.__dshTavernT?.("assetPackEntryUi.e1c7cb96") ?? "什么情景下用它");
  const withRemark=(value,text)=>{const next={...value};if(text)next.remark=text;else delete next.remark;return next;};
  const remarkField=({value,onCommit,controlLabel,className='',wide,key})=>h(InlineField,{key,kind:'text',multiline:true,lines:true,label:(globalThis.__dshTavernT?.("common.e0361480") ?? "备注"),controlLabel,wide,
    className:('ap-remark-field '+className).trim(),help:h(Help,{text:REMARK_HELP,label:(globalThis.__dshTavernT?.("assetPackEntryUi.4f47891d") ?? "备注 说明")}),hideEmpty:true,value:value||'',onCommit});
  const NOTE_HELP={
    backgrounds:(globalThis.__dshTavernT?.("assetPackEntryUi.dae667e9") ?? "会和名称一起发给导演，用来判断这一幕用哪个背景。只写适用情景，最多 300 字。"),
    music:(globalThis.__dshTavernT?.("assetPackEntryUi.cd6615a4") ?? "会和名称一起发给导演，用来判断什么时候放这首曲子。只写适用情景，最多 300 字。"),
    sfx:(globalThis.__dshTavernT?.("assetPackEntryUi.a4e75eb9") ?? "会和名称一起发给导演，用来判断什么时候触发这个音效。只写适用情景，最多 300 字。"),
    ambience:(globalThis.__dshTavernT?.("assetPackEntryUi.a5a37553") ?? "会和名称一起发给导演，用来判断什么时候播放这个环境音。只写适用情景，最多 300 字。"),
    looks:(globalThis.__dshTavernT?.("assetPackEntryUi.46989d1c") ?? "会和名称一起发给导演，用来判断什么时候用这个滤镜。最多 300 字。"),
    skins:(globalThis.__dshTavernT?.("assetPackEntryUi.8c1f8d88") ?? "精选舞台皮肤，只在相关剧情出现；填写一句适用场景。"),
    widgets:(globalThis.__dshTavernT?.("assetPackEntryUi.2847cec8") ?? "会和名称一起发给导演，用来判断什么时候放这个模组。最多 300 字。"),
    props:(globalThis.__dshTavernT?.("assetPackEntryUi.9aed11cd") ?? "会和名称一起发给导演，用来选择要展示的物品。最多 300 字。"),
    items:(globalThis.__dshTavernT?.("assetPackEntryUi.20ab4a67") ?? "物品的简短说明，不发给导演。"),
    timers:(globalThis.__dshTavernT?.("assetPackEntryUi.3b439b94") ?? "会和名称一起发给导演，用来判断什么时候开始这个计时。最多 300 字。")
  };
  // SillyTavern World Info wording — 「触发策略」 with 🔵 / 🟢, shown as just 蓝灯 / 绿灯.
  // the vector / semantic recall is removed — the help no longer promises a semantic fill.
  // absent fields are the mod defaults (60 s, story, no label, no fallback,
  // no performance). The look is not an entry's: it is the timer's options, set by the active skin (mod-options.js). A fallback is kept only by a reply deadline (manifest validation requires mode reply).
  // `performancePacks` are the full documents of the packs holding 演出 (useFullPacksOfKinds in EntryDetail; the list rows are
  // summaries without entries), null while they are read: the 时间到演出组合 row shows the shared spinner until then.
  function timerEntryFields({content,variantId,performancePacks:packs,entryHelp,writeContent}) {
    const set=(key,value)=>writeContent(c=>{const next={...c};if(value===undefined||value==='')delete next[key];else next[key]=value;if(key==='mode'&&value!=='reply')delete next.onTimeout;if(key==='mode'&&value==='reply')delete next.pauseOnChoices;return next;});
    const reply=content.mode==='reply',refKey=ref=>ref?ref.packId+'/'+ref.assetId:'';
    const timeupHelp=entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.3ad69906") ?? "时间到演出组合"),(globalThis.__dshTavernT?.("assetPackEntryUi.f5da4a16") ?? "时间到时播放的演出组合；演出组合全局开关关闭或素材不可用时不播放，计时照常结束。"));
    const performances=packs&&packs.flatMap(p=>p.manifest.assets.filter(a=>a.kind==='performances').map(a=>({value:p.manifest.id+'/'+a.id,label:a.name+(packs.length>1?' · '+(p.manifest.name||''):''),ref:{packId:p.manifest.id,kind:'performances',assetId:a.id}})));
    const current=refKey(content.onTimeup),missing=performances&&current&&!performances.some(o=>o.value===current);
    return [
      h(InlineField,{key:'mode',kind:'menu',label:(globalThis.__dshTavernT?.("assetPackEntryUi.b49ca151") ?? "计时方式"),value:reply?'reply':'story',help:entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.b49ca151") ?? "计时方式"),(globalThis.__dshTavernT?.("assetPackEntryUi.e244fb46") ?? "剧情倒计时：阅读时走；回应时限：等你回应时走，到时自动替你回应。打开菜单、履历、设置或手机时都暂停。")),
        options:[{value:'story',label:(globalThis.__dshTavernT?.("assetPackEntryUi.e98c8519") ?? "剧情倒计时")},{value:'reply',label:(globalThis.__dshTavernT?.("assetPackEntryUi.38bb8206") ?? "回应时限")}],onCommit:v=>set('mode',v==='story'?undefined:v)}),
      // a number, like 身高: keeps its box in the pencil grid.
      h(InlineField,{key:'seconds:'+variantId,kind:'text',pencil:false,label:(globalThis.__dshTavernT?.("assetPackEntryUi.7a886eba") ?? "时长（秒）"),value:content.seconds===undefined?'':String(content.seconds),placeholder:'60',
        help:entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.7a886eba") ?? "时长（秒）"),(globalThis.__dshTavernT?.("assetPackEntryUi.7084be47") ?? "导演开始计时却没写时长时用这个；最多 86400 秒。")),
        validate:v=>{if(!v.trim())return '';const n=Number(v);return Number.isFinite(n)&&n>=0.001&&n<=86400?'':(globalThis.__dshTavernT?.("assetPackEntryUi.51e6ee53") ?? "填 0.001–86400 之间的秒数");},
        onCommit:v=>set('seconds',v.trim()?Number(v):undefined)}),
      h(InlineField,{key:'label:'+variantId,kind:'text',label:(globalThis.__dshTavernT?.("assetPackEntryUi.c10bbf5d") ?? "显示名"),value:content.label||'',placeholder:reply?(globalThis.__dshTavernT?.("assetPackEntryUi.38bb8206") ?? "回应时限"):(globalThis.__dshTavernT?.("assetPackEntryUi.80176c18") ?? "倒计时"),help:entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.c10bbf5d") ?? "显示名"),(globalThis.__dshTavernT?.("assetPackEntryUi.096ec6af") ?? "计时条上显示的名字，一行，最多 80 字。")),
        validate:v=>/[\r\n]/.test(v)?(globalThis.__dshTavernT?.("assetPackEntryUi.1ee2f250") ?? "只能一行"):chars(v)>80?(globalThis.__dshTavernT?.("assetPackEntryUi.395b9c04") ?? "最多 80 字"):'',onCommit:v=>set('label',v.trim()||undefined)}),
      // pauseOnChoices: a story countdown that holds while the player picks from the end-of-round choices.
      !reply&&h(InlineField,{key:'choices',kind:'menu',label:(globalThis.__dshTavernT?.("assetPackEntryUi.79097688") ?? "选择时"),value:content.pauseOnChoices?'pause':'run',help:entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.79097688") ?? "选择时"),(globalThis.__dshTavernT?.("assetPackEntryUi.d1a8e745") ?? "轮末选项等你选择、输入时，计时是否继续走。例如限时审判的时钟可以在你选择时冻结。")),
        options:[{value:'run',label:(globalThis.__dshTavernT?.("assetPackEntryUi.1d7ec6d9") ?? "继续计时")},{value:'pause',label:(globalThis.__dshTavernT?.("assetPackEntryUi.0f694c0d") ?? "暂停计时")}],onCommit:v=>set('pauseOnChoices',v==='pause'?true:undefined)}),
      reply&&h(InlineField,{key:'timeout:'+variantId,kind:'text',label:(globalThis.__dshTavernT?.("assetPackEntryUi.0fab83b9") ?? "超时回应"),value:content.onTimeout||'',placeholder:(globalThis.__dshTavernT?.("assetPackEntryUi.b9096d27") ?? "不自动回应"),
        help:entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.0fab83b9") ?? "超时回应"),(globalThis.__dshTavernT?.("assetPackEntryUi.85b3f39b") ?? "时间到而你还没开始输入时，自动替你发出的回应，例如「沉默」。最多 160 字。")),
        validate:v=>chars(v)>160?(globalThis.__dshTavernT?.("assetPackEntryUi.5096e769") ?? "最多 160 字"):'',onCommit:v=>set('onTimeout',v.trim()||undefined)}),
      !performances?h(InlineRow,{key:'timeup',label:(globalThis.__dshTavernT?.("assetPackEntryUi.3ad69906") ?? "时间到演出组合"),help:timeupHelp},h('span',{className:'ap-loading',role:'status','aria-label':(globalThis.__dshTavernT?.("assetPackEntryUi.39b4c8ec") ?? "正在读取演出组合")},h(Spinner))):
      h(InlineField,{key:'timeup',kind:'menu',label:(globalThis.__dshTavernT?.("assetPackEntryUi.3ad69906") ?? "时间到演出组合"),value:current,help:timeupHelp,
        options:[{value:'',label:(globalThis.__dshTavernT?.("assetPackEntryUi.232b8c37") ?? "不播放")},...(missing?[{value:current,label:(globalThis.__dshTavernT?.("assetPackEntryUi.83204fab") ?? "不可用的演出组合")}]:[]),...performances.map(({value,label})=>({value,label}))],
        onCommit:v=>set('onTimeup',v?performances.find(o=>o.value===v)?.ref||content.onTimeup:undefined)})
    ].filter(Boolean);
  }
const LAMP_HELP=(globalThis.__dshTavernT?.("assetPackEntryUi.7bd76e8d") ?? "同 SillyTavern 世界书：蓝灯始终可选，绿灯在名称或触发词命中时才选。");
  // one control for 「启用」 and the lamp. 关闭 stores enabled: false and keeps
  // recall.mode, so turning it back on returns to the same lamp (the figure editor's outfit lamp uses the same mapping).
  // Only stage skins stay outside the director's recall catalogue.
  // 演出风格 is 启用 / 关闭 as well — its pack's lamp decides where it applies.
  // a standalone 舞台皮肤 entry is 启用 / 关闭 too: 启用 skins are offered as 默认皮肤 / 本卡皮肤, a 关闭 one is not
  // (a card still set to it shows its fallback until it is back). Skins inside a performance are untouched.
  const LAMPLESS_KINDS=['skins','directions','entrances'],STATELESS_KINDS=['entrances'];
  // Entrances are explicit card choices, never selected through lamps.
  // a 其他 folder (other) is read only by its card's own plugin: on or off, never the director's.
  const BLUE_ONLY_KINDS=['videos','other'],UNDIRECTED_KINDS=['entrances','videos','other'];
  const lampChoices=kind=>BLUE_ONLY_KINDS.includes(kind)?['constant','off']:undefined;
  const BLUE_ONLY_HELP={videos:(globalThis.__dshTavernT?.("assetPackEntryUi.058c50d2") ?? "蓝灯：引用它的入场演出、演出或皮肤可以播放它；关闭：不播放（引用方改用自己的画面）。"),other:"蓝灯：绑定这个素材包的卡，它的插件可以按路径读取这个文件夹里的文件；关闭：插件读不到。导演永远看不到「其他」条目。"};
  const LAMPLESS_HELP={skins:(globalThis.__dshTavernT?.("assetPackEntryUi.6314a71b") ?? "启用的皮肤可以选作默认皮肤和本卡皮肤。关闭：不再出现在选择里；正在用它的卡改用默认皮肤，重新启用后恢复。"),directions:(globalThis.__dshTavernT?.("assetPackEntryUi.a768e946") ?? "启用的演出风格每次都发给导演，不用触发词。素材包亮蓝灯（全局）时算玩家的，只亮绿灯（本卡）时算卡片作者的；两者是同类条目，可同时启用叠加，冲突由作者和玩家自行管理。导演指令的开关和每轮上限始终优先。关闭：不再发送。")};
  // the stored `category` reads as 「标签」 — it only filters the library.
  // 标签 holds several tags; each chip is one full path (/ is a level inside it).
  const CATEGORY_HELP=(globalThis.__dshTavernT?.("assetPackEntryUi.631465ed") ?? "可以有多个；用 / 分级。只用来筛选和分组物品，不发给导演。");
  const INVENTORY_ID_HELP=(globalThis.__dshTavernT?.("assetPackEntryUi.863aad17") ?? "和背包变量里物品的标识一致时，按它对上背包；不填就按名称。");
  const entryLamp=(asset,onOff)=>asset.enabled===false?'off':onOff?'on':asset.recall?.mode==='constant'?'constant':'keyword';
  const setEntryLamp=(c,mode)=>mode==='off'?{...c,enabled:false}:mode==='on'?{...c,enabled:true}:{...c,enabled:true,recall:{...c.recall,mode}};
  // The stored tags through the one shared reader (assetTags, protocol asset-tags.cjs): a legacy single path is one tag.
  const categoryTags=value=>assetTags.paths(value).filter(tag=>typeof tag==='string'&&tag);
  const splitTags=text=>assetTags.normalize(String(text||'').split(/[、,，\n]/));
  const tagsProblem=list=>list.length>32?(globalThis.__dshTavernT?.("assetPackEntryUi.040a4b43") ?? "标签最多 32 个"):list.some(tag=>[...tag].length>120)?(globalThis.__dshTavernT?.("assetPackEntryUi.2f78d0cb") ?? "每个标签最多 120 字"):'';
  const chars=value=>[...String(value||'')].length;
  // English commas are the documented separator; a full-width comma is tolerated so a pasted list never fuses.
  const splitKeywords=value=>[...new Set(String(value||'').split(/[,，]/).map(word=>word.trim()).filter(Boolean))];
  // the candidates a chip field offers (InlineField `suggest`), most used
  // first: this pack's entries of the same kind, then its other entries, then (with `packs`) every other installed pack.
  // Read from the manifests already loaded — no new data. `read(asset)` lists an entry's words.
  function entryWordCandidates(pack,kind,read,packs=[]){
    const bands=[new Map(),new Map(),new Map()],packId=pack?.manifest?.id;
    const count=(band,asset)=>{for(const word of read(asset)||[])band.set(word,(band.get(word)||0)+1);};
    for(const asset of pack?.manifest?.assets||[])count(bands[asset.kind===kind?0:1],asset);
    for(const other of packs||[])if(other?.manifest&&other.manifest.id!==packId)for(const asset of other.manifest.assets||[])count(bands[2],asset);
    const ranked=bands.flatMap(band=>[...band].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'zh')).map(([word])=>word));
    return [...new Set(ranked)];
  }
  // Words are optional in every lamp: the name is always matched; a new entry still starts 关闭.
  const TRIGGER_HELP=(globalThis.__dshTavernT?.("assetPackEntryUi.5bbf9546") ?? "名称本身也算触发词。可以再加几个正文里会出现的其他叫法或场景词，每个 2–40 字；不填也行。");
  // `fresh`: an entry the player just added (关闭, no words) — the field stands open with the caret in it and a hint after it.
  const triggerFields=({value,suggest,onCommit,fresh})=>[
    h(InlineField,{key:'triggers',kind:'chips',label:(globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"),autoEdit:fresh||undefined,help:entryHelp((globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"),TRIGGER_HELP),value,split:splitKeywords,validate:keywordProblem,suggest,onCommit}),
    fresh&&h('p',{key:'triggers-hint',className:'ap-hint-line ap-trigger-hint',role:'status'},(globalThis.__dshTavernT?.("assetPackEntryUi.1ffd89d1") ?? "可以填几个正文里会出现的词，再打开蓝灯/绿灯"))];
  function keywordProblem(words){
    if(words.length>16)return (globalThis.__dshTavernT?.("assetPackEntryUi.862c9008") ?? "触发词最多 16 个");
    const bad=words.find(word=>chars(word)<2||chars(word)>40);
    return bad?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.fe59d7aa", { p0: bad }) : (`「${bad}」需为 2–40 字`)):'';
  }
  // Pure: applies the expanded-editor fields onto the *current* entry so inline edits made meanwhile survive.
  function applyEntryFields(current,fields){
    const next={...current,...fields.top,recall:{...current.recall,...fields.recall}};
    if(fields.recall.keywords){
      const synonyms=Object.fromEntries(Object.entries(current.recall.synonyms||{}).filter(([key,words])=>fields.recall.keywords.includes(key)&&words.length));
      if(Object.keys(synonyms).length)next.recall.synonyms=synonyms;else delete next.recall.synonyms;
    }
    for(const key of ['category','usage'])if(next[key]==='')delete next[key];
    for(const key of Object.keys(fields.top))if(fields.top[key]===undefined)delete next[key];
    return next;
  }
  // Media leases are serialized server-side; bounding concurrency (and retrying once) keeps late requests
  // from hitting the transport timeout, which used to leave placeholder letters instead of images.
  const leaseQueues=new WeakMap();
  function leaseMedia(binding,input){
    if(!binding?.previewMedia)return Promise.reject(new Error((globalThis.__dshTavernT?.("assetPackEntryUi.5f0c88c5") ?? "素材预览不可用")));
    let queue=leaseQueues.get(binding);
    if(!queue){queue={active:0,waiting:[]};leaseQueues.set(binding,queue);}
    return new Promise((resolve,reject)=>{
      const run=async()=>{
        queue.active++;
        try{let result;try{result=await binding.previewMedia(input);}catch(_){await new Promise(r=>setTimeout(r,400));result=await binding.previewMedia(input);}resolve(result);}
        catch(error){reject(error);}
        finally{queue.active--;queue.waiting.shift()?.();}
      };
      if(queue.active<3)run();else queue.waiting.push(run);
    });
  }
  // Shared, briefly retained image leases: every thumbnail of the same pack image shares one lease, and the lease outlives
  // its last user by MEDIA_HOLD_MS, so a remount (modal reopened, outfit switched back, list re-rendered) paints the image
  // in its first frame instead of an empty box. dropMedia evicts a lease whose URL stopped loading (pack rewritten).
  const MEDIA_HOLD_MS=30000,mediaShares=new WeakMap();
  const mediaKey=(packId,hash)=>packId+'\n'+hash;
  function peekMedia(binding,packId,hash){return hash&&binding?mediaShares.get(binding)?.get(mediaKey(packId,hash))?.url||null:null;}
  function settleMedia(entry){
    if(entry.refs>0)return;
    const free=()=>{if(entry.refs>0)return;if(entry.map.get(entry.key)===entry)entry.map.delete(entry.key);const release=entry.release;entry.release=null;release?.();};
    clearTimeout(entry.timer);entry.timer=null;
    if(entry.dropped)return free();
    entry.timer=setTimeout(free,MEDIA_HOLD_MS);entry.timer?.unref?.();
  }
  // → Promise<{url, release}>; release() is idempotent.
  function holdMedia(binding,packId,hash){
    let map=mediaShares.get(binding);if(!map){map=new Map();mediaShares.set(binding,map);}
    const key=mediaKey(packId,hash);let entry=map.get(key);
    if(!entry){entry={key,map,url:null,release:null,refs:0,timer:null,dropped:false,promise:null};map.set(key,entry);
      const own=entry;own.promise=leaseMedia(binding,{packId,hash}).then(media=>{own.url=media.url;own.release=media.release;if(own.refs<=0)settleMedia(own);return media.url;},error=>{if(map.get(key)===own)map.delete(key);throw error;});}
    const held=entry;held.refs++;clearTimeout(held.timer);held.timer=null;
    let done=false;const release=()=>{if(done)return;done=true;held.refs--;settleMedia(held);};
    return held.promise.then(url=>({url,release}),error=>{release();throw error;});
  }
  function dropMedia(binding,packId,hash){
    const map=mediaShares.get(binding),entry=map?.get(mediaKey(packId,hash));if(!entry)return;
    map.delete(entry.key);entry.dropped=true;clearTimeout(entry.timer);settleMedia(entry);
  }
  // 下载 in a picture's menu saves the original file (the blob through its
  // lease, never a thumbnail tier) as `<name>.<ext>` by the desktop's download manager, like the other exports.
  function savePictureFile(blob,filename){
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function downloadPackMedia(binding,pack,hash,name){
    const media=await holdMedia(binding,pack.manifest.id,hash);
    try{const response=await fetch(media.url);if(!response.ok)throw new Error((globalThis.__dshTavernT?.("assetPackEntryUi.a9592627") ?? "没能下载这张图"));savePictureFile(await response.blob(),name+'.'+pack.manifest.blobs[hash].ext);}
    finally{media.release();}
  }
  // One preview at a time per pack modal; `time` / `duration` drive the music player's progress line.
  // the preview plays at the entry's own 音量 (the gain the stage applies to
  // it), and level() follows the slider while that entry is playing.
  const entryContent=(asset,id)=>asset?.variants?assetVariantRow(asset.variants,id).content:asset;
  const entryView=(asset,id)=>{const {variants,...view}={...asset,...entryContent(asset,id)};return view;};
  const entryVolume=asset=>typeof asset?.volume==='number'?Math.min(1,Math.max(0,asset.volume)):1;
  const previewFailure=code=>Object.assign(new Error(code),{code});
  function previewWait(work,ms,code,signal){
    let timer,abort;
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(previewFailure(code)),ms);abort=()=>reject(previewFailure('ABORTED'));if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});});
    return Promise.race([work,deadline]).finally(()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);});
  }
  function previewAudioError(audio){return previewFailure(({2:'AUDIO_NETWORK',3:'AUDIO_DECODE',4:'AUDIO_FORMAT'})[audio.error?.code]||'AUDIO_GONE');}
  function previewErrorText(error){
    const code=typeof error?.code==='string'?error.code:error?.name;
    return ({TIMEOUT:(globalThis.__dshTavernT?.("assetPackEntryUi.f21c4354") ?? "本机素材请求超时，请重新载入声音页后再试。"),AUDIO_TIMEOUT:(globalThis.__dshTavernT?.("assetPackEntryUi.b93d5b72") ?? "音频加载超时，请重新播放；若仍失败，请重新载入声音页。"),MEDIA_TIMEOUT:(globalThis.__dshTavernT?.("assetPackEntryUi.3964d06b") ?? "本机素材读取超时，请重新载入声音页后再播放。"),AUDIO_NETWORK:(globalThis.__dshTavernT?.("assetPackEntryUi.f3d6df03") ?? "音频读取中断，请重新播放；若仍失败，请重新载入声音页。"),AUDIO_DECODE:(globalThis.__dshTavernT?.("assetPackEntryUi.9bb33fd8") ?? "无法解码这段录音，请换用有效的 WAV 或 MP3 文件。"),AUDIO_FORMAT:(globalThis.__dshTavernT?.("assetPackEntryUi.30dad510") ?? "录音格式不受支持或文件已失效，请重新上传 WAV 或 MP3。"),AUDIO_GONE:(globalThis.__dshTavernT?.("assetPackEntryUi.7a3b5b83") ?? "录音不存在或已失效，请重新载入声音页，必要时重新上传。"),ASSET_UNAVAILABLE:(globalThis.__dshTavernT?.("assetPackEntryUi.7472736d") ?? "本机素材不可用，请重新载入声音页并检查录音是否仍在。"),NotAllowedError:(globalThis.__dshTavernT?.("assetPackEntryUi.6c306764") ?? "浏览器阻止了播放，请再次点击播放按钮。"),ABORTED:(globalThis.__dshTavernT?.("assetPackEntryUi.fb802ff6") ?? "播放已中断，请重新播放。"),AbortError:(globalThis.__dshTavernT?.("assetPackEntryUi.58813389") ?? "播放请求已中断，请重新播放。"),TimeoutError:(globalThis.__dshTavernT?.("assetPackEntryUi.aa714615") ?? "请求超时，请重新载入声音页后再试。")})[code]||(globalThis.__dshTavernT?.("assetPackEntryUi.eabece44") ?? "播放失败，请重新载入声音页并检查录音文件。");
  }
  function clearPreviewAudio(audio){if(!audio)return;audio.onended=audio.onerror=audio.ontimeupdate=null;audio.pause();forkStageAudio.release(audio);audio.removeAttribute('src');audio.load();}
  async function playPreviewAudio(audio,signal){
    let onError;
    const failed=new Promise((_,reject)=>{onError=()=>reject(previewAudioError(audio));audio.addEventListener('error',onError,{once:true});});
    try{await previewWait(Promise.race([Promise.resolve().then(()=>audio.play()),failed]),15000,'AUDIO_TIMEOUT',signal);}
    finally{audio.removeEventListener('error',onError);}
  }
  // `speech` (optional, the figure editor's usePreviewSpeech): the playing clip drives the preview card's mouth.
  function useAudioPreview(binding,packId,speech){
    const [state,setState]=React.useState(null),current=React.useRef(null);
    function stop(){const playing=current.current;current.current=null;if(playing){playing.cancelled=true;playing.abort.abort(previewFailure('ABORTED'));try{clearPreviewAudio(playing.audio);}catch(_){}if(playing.audio)speech?.hush(playing.audio);playing.release?.();}setState(null);}
    async function toggle(asset){
      asset=entryView(asset);
      const id=asset.kind+'/'+asset.id;
      if(current.current?.id===id){stop();return;}
      stop();
      if(!asset.media)return;
      const playing={id,abort:new AbortController()};current.current=playing;setState({id,status:'loading'});
      const failed=error=>{if(current.current===playing){stop();setState({id,status:'error',error:previewErrorText(error)});}};
      try{
        if(typeof Audio==='undefined')throw previewFailure('AUDIO_FORMAT');
        const media=await previewWait(leaseMedia(binding,{packId,hash:asset.media}).then(media=>{if(playing.cancelled)media.release();return media;}),15000,'MEDIA_TIMEOUT',playing.abort.signal);
        if(playing.cancelled)return;
        playing.release=media.release;
        const audio=new Audio(media.url);playing.audio=audio;
        forkStageAudio.preview(audio,asset.loudness,['music','sfx','ambience'].includes(asset.kind)?asset.kind:'voice',{volume:entryVolume(asset),gainDb:asset.gainDb});
        audio.onended=()=>{if(current.current===playing)stop();};
        audio.onerror=()=>failed(previewAudioError(audio));
        audio.ontimeupdate=()=>{if(current.current===playing)setState({id,status:'playing',time:audio.currentTime,duration:audio.duration});};
        await playPreviewAudio(audio,playing.abort.signal);
        if(current.current===playing){setState({id,status:'playing',time:audio.currentTime||0,duration:audio.duration});speech?.speak(audio,asset.mood);}
      }catch(error){failed(error);}
    }
    function level(asset,value){const playing=current.current;if(playing?.audio&&playing.id===asset.kind+'/'+asset.id)forkStageAudio.trim(playing.audio,value);}
    React.useEffect(()=>stop,[binding,packId]);
    return {state,toggle,stop,level};
  }
  const playTime=s=>Number.isFinite(s)?Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0'):'–:––';
  function PlayButton({audio,asset,big}) {
    const id=asset.kind+'/'+asset.id,status=audio.state?.id===id?audio.state.status:null,on=status==='playing'||status==='loading';
    return h('button',{type:'button',className:'ap-play'+(big?' is-big':''),'data-state':status||undefined,'aria-pressed':on,'aria-label':(on?(globalThis.__dshTavernT?.("assetPackEntryUi.a35a6fc9") ?? "停止试听 "):(globalThis.__dshTavernT?.("assetPackEntryUi.6028bff5") ?? "试听 "))+asset.name,title:status==='error'?(globalThis.__dshTavernT?.("assetPackEntryUi.4c97c6f9") ?? "无法播放"):undefined,disabled:!asset.media,onClick:e=>{e?.stopPropagation?.();audio.toggle(asset);}},
      status==='loading'?h(Spinner,{key:'loading'}):h('svg',{viewBox:'0 0 20 20','aria-hidden':true},status==='playing'?h('path',{d:'M7 5v10M13 5v10',className:'is-stroke'}):h('path',{d:'M7 4.6v10.8L15.6 10z',className:'is-fill'})));
  }
  // a 舞台皮肤 entry previews itself — a small stage with the skin's text box, its
  // nameplate and one sample line in the skin's own fonts and colours (dsh.skin/1: textbox.paint / shape, nameplate,
  // font, textStyle, cursor). `compact` is the list thumbnail: the same box with bars instead of text. Fonts register
  // lazily through tavernFonts; until a face loads the line reads in the fallback stack.
  const SKIN_SAMPLE_NAME='？？？',SKIN_SAMPLE_LINE=[(globalThis.__dshTavernT?.("assetPackEntryUi.97b957b4") ?? "……你、你还有"),(globalThis.__dshTavernT?.("assetPackEntryUi.7b84c79e") ?? "什么事"),'。'];
  function useSkinFonts(ids) {
    const api=typeof tavernFonts!=='undefined'?tavernFonts:null,[,setTick]=React.useState(0),key=ids.filter(Boolean).join('|');
    React.useEffect(()=>{if(!api||!key)return;let live=true;Promise.all(key.split('|').map(id=>api.ensure(id).catch(()=>null))).then(()=>{if(live)setTick(n=>n+1);});return()=>{live=false;};},[api,key]);
    return id=>{const font=id&&api?.get?.(id);return font?JSON.stringify(font.family)+', '+(font.category==='serif'?'serif':'sans-serif'):undefined;};
  }
  function skinSampleStyle(skin) {
    const paint=skin.textbox.paint,shape=skin.textbox.shape||{},plate=skin.nameplate,ts=skin.textStyle||{};
    const rings=(list,base=0)=>{let at=base;return (list||[]).map(r=>{at+=r.width;return '0 0 0 '+at+'px '+r.color;});};
    const border=shape.borderWidth??1,line=paint.border||paint.fgMuted||paint.fg;
    return {box:{background:paint.bg,color:paint.fg,borderRadius:Math.min(shape.radius??10,18)+'px',border:border?border+'px solid '+line:'none',
        boxShadow:[...rings(shape.rings,0),'0 6px 18px rgb(0 0 0 / .28)'].join(', '),fontWeight:ts.weight,letterSpacing:ts.letterSpacing!==undefined?ts.letterSpacing+'em':undefined},
      plate:{background:plate.shape==='plain'?'transparent':plate.paint.bg,color:plate.paint.fg,boxShadow:plate.shape==='plain'?undefined:[...(plate.paint.border?['0 0 0 1px '+plate.paint.border]:[]),...rings(plate.rings,plate.paint.border?1:0)].join(', ')||undefined,
        transform:plate.rotate?'rotate('+plate.rotate+'deg)':undefined,letterSpacing:plate.letterSpacing!==undefined?plate.letterSpacing+'em':undefined},
      emphasis:ts.emphasis||paint.accent||paint.fg,cursor:skin.cursor?.color||paint.accent||paint.fg,muted:paint.fgMuted||paint.fg};
  }
  function SkinSample({skin,label,compact=false,className=''}) {
    const face=useSkinFonts(compact||!skin?[]:[skin.font?.body,skin.font?.name]);
    if(!skin?.textbox?.paint||!skin.nameplate?.paint)return h('span',{className:compact?'ap-item-glyph':'ap-hero-glyph','data-kind':'skins'},h(KindIcon,{kind:'skins'}));
    const s=skinSampleStyle(skin),plain=skin.nameplate.shape==='plain';
    return h('span',{className:'ap-skin-sample'+(compact?' is-compact':'')+(className?' '+className:''),role:compact?undefined:'img','aria-label':compact?undefined:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.ec5d4fe8", { p0: label||skin.label }) : ((label||skin.label)+' 预览')),'aria-hidden':compact||undefined},
      h('span',{className:'ap-skin-sample-box',style:s.box},
        h('span',{className:'ap-skin-sample-plate','data-shape':skin.nameplate.shape,'data-plain':plain||undefined,style:{...s.plate,fontFamily:face(skin.font?.name)}},compact?null:SKIN_SAMPLE_NAME),
        compact?h(React.Fragment,null,h('i',{className:'ap-skin-sample-bar',style:{background:skin.textbox.paint.fg}}),h('i',{className:'ap-skin-sample-bar is-short',style:{background:s.muted}})):
          h('span',{className:'ap-skin-sample-line',style:{fontFamily:face(skin.font?.body),lineHeight:skin.textStyle?.lineHeight}},SKIN_SAMPLE_LINE[0],h('em',{style:{color:s.emphasis}},SKIN_SAMPLE_LINE[1]),SKIN_SAMPLE_LINE[2]),
        h('i',{className:'ap-skin-sample-cursor',style:{borderTopColor:s.cursor}})));
  }
  // a long entry list —
  // the 素材库 column and the wizard's grids — mounts only what is near view. Up to WINDOW_MIN items it is one plain list;
  // above, the items are cut into blocks of whole grid rows (the columns the CSS grid actually laid out, measured by any
  // block on screen) and a block far from its scroll container's view is an empty box of its height (IntersectionObserver
  // rooted at that container, so the margin counts inside a scrolling panel too). Pictures inside still load lazily on
  // their own (Thumb). `head`: a first row before the items (「＋ 新建<种类>」); `tail`: a last row after them.
  const WINDOW_MIN=24,WINDOW_ROWS=6;
  function WindowedItems({items,render,className,blockClassName=className,label,multi,head=null,tail=null}) {
    const big=items.length>WINDOW_MIN&&typeof IntersectionObserver!=='undefined'&&typeof ResizeObserver!=='undefined';
    const box=React.useRef(null),[grid,setGrid]=React.useState(null);
    const onMeasure=({columns,row})=>setGrid(g=>g&&g.columns===columns&&Math.abs(g.row-row)<0.5?g:{columns,row,root:g?.root??scrollParent(box.current)});
    const list={role:'listbox','aria-multiselectable':multi||undefined,'aria-label':label};
    if(!big)return h('ul',{className,...list},head,items.map(render),tail);
    // Until a block is measured only the first shows (no zero-height boxes that would all count as near).
    const size=(grid?.columns||1)*WINDOW_ROWS,blocks=[];
    for(let at=0;at<(grid?items.length:1);at+=size)blocks.push(items.slice(at,at+size));
    return h('div',{ref:box,className:className+' ap-windowed',...list},
      head&&h('ul',{role:'none',className:blockClassName},head),
      blocks.map((block,index)=>h(WindowBlock,{key:index,className:blockClassName,height:grid?Math.ceil(block.length/grid.columns)*grid.row:0,root:grid?.root,ready:!!grid,start:index===0,block,render,onMeasure})),
      tail&&h('ul',{role:'none',className:blockClassName},tail));
  }
  // the pack manifest's order is the one order of a kind's list — the library,
  // 舞台设置, the phone's contacts and every figure picker read it as is (nothing sorts figures by name). The library is the
  // one place that changes it, through the shared useListReorder (inline-field.js).
  // Whether an element has come near its scroll container's view (once true, it stays): a costly picture (a cast face cut
  // from a full sprite) starts only then, so a long page of faces loads from the top instead of all at once.
  function useNearView(margin='400px') {
    const ref=React.useRef(null),[near,setNear]=React.useState(typeof IntersectionObserver==='undefined');
    React.useEffect(()=>{if(near||!ref.current)return;
      const io=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){setNear(true);io.disconnect();}},{root:scrollParent(ref.current),rootMargin:margin});io.observe(ref.current);return()=>io.disconnect();},[near]);
    return [ref,near];
  }
  function WindowBlock({className,height,root,ready,start,block,render,onMeasure}) {
    const ref=React.useRef(null),list=React.useRef(null),[near,setNear]=React.useState(start);
    React.useEffect(()=>{if(!ready||!ref.current)return;
      const io=new IntersectionObserver(entries=>{for(const entry of entries)setNear(entry.isIntersecting);},{root,rootMargin:'800px 0px'});io.observe(ref.current);return()=>io.disconnect();},[ready,root]);
    (React.useLayoutEffect||React.useEffect)(()=>{const el=list.current;if(!near||!el)return;
      const measure=()=>{const columns=Math.max(1,getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length),rows=Math.ceil(el.children.length/columns);if(rows)onMeasure({columns,row:el.offsetHeight/rows});};
      measure();const ro=new ResizeObserver(measure);ro.observe(el);return()=>ro.disconnect();},[near]);
    return h('div',{ref,role:'none',style:near?undefined:{height:height+'px'}},near&&h('ul',{ref:list,role:'none',className},block.map(render)));
  }
  // Left column row of the pack modal: lead (thumbnail / play / avatar / glyph) · name (+ figure meta) · recall dot.
  // `checked` is null outside select mode; in select mode a click toggles the row (onSelect gets the click, for Shift ranges).
  // the row keeps its normal look in select mode — the round check sits on
  // the lead's corner (.ap-item-lead-box), so entering the mode moves nothing; a press on the check toggles the row too.
  // `onPreview` makes the thumbnail its own button that opens the large view (the row's
  // check and name still toggle it).
  // `reorder`: the row's drag / Alt+↑↓ props from useListReorder, when its list can be reordered.
  // `menu(close)`: the row's own menu (useContextMenu: right click, Shift+F10, a long press — which on a reorderable row
  // is the hold released without dragging); the click still opens the entry.
  // a 其他 entry's folder in words, 「128 个文件 · 66.8 MB」: the files of its 'other' bundle (no per-file thumbnails).
  const otherFolderText=(pack,asset)=>{const prefix='bundles/'+entryContent(asset).bundleKey+'/',files=pack.manifest.files.filter(f=>f.path.startsWith(prefix));return files.length+' 个文件 · '+catBytes(files.reduce((n,f)=>n+f.size,0));};
  function EntryItem({binding,pack,kind,item,focused,checked,audio,ctx,onSelect,onLamp,onPreview,reorder,menu=null}) {
    const packId=pack.manifest.id,figure=kind==='figures';
    const rowMenu=useContextMenu({label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: item.name }) : (item.name+' 操作')),content:checked===null?menu:null,hold:!reorder?.['data-reorder-id']});
    // Library thumbnails describe stored art, including disabled figures/outfits.
    const thumbnail=figure?{...item,enabled:true,outfits:item.outfits.map(o=>({...o,enabled:true}))}:null;
    // an 物品 without its own picture shows its pack's icon of its deepest tag (assetTags.icon).
    const lead=['backgrounds','cg','props'].includes(kind)?h(Thumb,{binding,packId,hash:entryContent(item).media||(kind==='props'?assetTags.icon(pack.manifest,item.category):null),label:item.name,className:'ap-item-thumb'+(kind==='props'?' is-object':'')}):AUDIO_KINDS.includes(kind)?h(PlayButton,{audio,asset:entryView(item)}):
      figure?h(FigureCastFace,{binding,packId,pack,figure:item,sprites:pack.sprites,avatar:figureAvatar(thumbnail,pack.sprites),label:item.name,className:'ap-item-avatar',frame:'face'}):
      kind==='skins'?h(SkinSample,{skin:pack.skins?.[item.id],label:item.name,compact:true}):h('span',{className:'ap-item-glyph'},h(KindIcon,{kind}));
    const unillustrated=figure&&!item.outfits.some(o=>o.sprite||o.live2d||o.spine);
    // Keep the appearance status inline; the figure page lists the outfits.
    return h('li',{role:'option','aria-selected':checked===null?focused:checked,className:'ap-item'+(checked!==null?' is-picking':'')+(figure?' is-figure':''),'data-checked':checked||undefined,'data-disabled':item.enabled===false||undefined,onClick:onSelect,...mergeProps(reorder,rowMenu.target)},
      rowMenu.layer,
      h('span',{className:'ap-item-lead-box'},
        onPreview?h('button',{type:'button',className:'ap-item-lead','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.c75fe0da", { p0: item.name }) : ('查看大图 '+item.name)),title:(globalThis.__dshTavernT?.("common.c09b5207") ?? "查看大图"),onClick:e=>{e?.stopPropagation?.();onPreview();}},lead):lead,
        checked!==null&&h('span',{className:'ap-check-mark','aria-hidden':true},checked&&h(Glyph,{name:'check'}))),
      h('button',{type:'button',className:'ap-item-main','aria-keyshortcuts':rowMenu.trigger['aria-keyshortcuts'],onClick:e=>{e?.stopPropagation?.();onSelect(e);}},h('span',{className:'ap-item-name'},item.name),unillustrated&&h('span',{className:'ap-item-meta'},(globalThis.__dshTavernT?.("assetPackEntryUi.b8dd6dfd") ?? "未出图")),kind==='other'&&h('span',{className:'ap-item-meta'},otherFolderText(pack,item))),
      !figure&&item.recall&&!STATELESS_KINDS.includes(kind)&&(onLamp?h(LampMenu,{mode:entryLamp(item,LAMPLESS_KINDS.includes(kind)),onOff:LAMPLESS_KINDS.includes(kind),choices:lampChoices(kind),label:item.name+(LAMPLESS_KINDS.includes(kind)?(globalThis.__dshTavernT?.("assetPackEntryUi.071f0fd0") ?? " 的状态"):(globalThis.__dshTavernT?.("assetPackEntryUi.ea17e471") ?? " 的触发策略")),
          anchorClassName:'ap-item-lamp-anchor',className:'ap-item-lamp',onChange:onLamp}):
        (()=>{const lamp=entryLamp(item,LAMPLESS_KINDS.includes(kind)),word=ENTRY_LAMPS[lamp];return h('span',{className:'ap-item-lamp','data-mode':lamp,role:'img','aria-label':word,title:word},h('span',{className:'ap-lamp-dot'}));})()));
  }
  // the one lamp menu — entry rows, the cast faces in 舞台设置, an entry's / a CG's
  // 触发策略 row. A lamp dot that opens the inline-field popup (floats in the top layer, so a list or a tile grid never clips it):
  // 蓝灯 / 绿灯 / 关闭, or 启用 / 关闭 (`onOff`, kinds the director never picks by lamp). `named` (a 「label value」 row) reads
  // 「● 绿灯 ⌄」 like a menu field. Clicks and Enter / Space stay inside the anchor, so choosing a lamp never also selects (or,
  // in 多选, ticks) the row. `onChange` may return a promise (one CAS write per choice); the dot is busy until it settles.
  const ENTRY_LAMPS={constant:(globalThis.__dshTavernT?.("common.7fdf373b") ?? "蓝灯"),keyword:(globalThis.__dshTavernT?.("common.5ca79cca") ?? "绿灯"),on:(globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用"),off:(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")};
  // `words` renames the states where the lamp is the page's own vocabulary (世界书条目: 常驻 / 普通 / 禁用).
  function LampMenu({mode,onOff=false,choices,label,onChange,named=false,anchorClassName='',className='',disabled=false,words=ENTRY_LAMPS}) {
    const pop=useInlinePopup(),[busy,setBusy]=React.useState(false),name=words[mode];
    const pick=value=>{pop.close(true);if(value===mode)return;setBusy(true);Promise.resolve(onChange(value)).finally(()=>setBusy(false));};
    return h('span',{className:anchorClassName||'ap-lamp-anchor',ref:pop.root,onKeyDown:e=>{if(pop.open||e.key!=='Escape')e.stopPropagation();pop.keys(e);},onClick:e=>e.stopPropagation()},
      h('button',{ref:pop.trigger,type:'button',className:named?'fork-inline-trigger ap-lamp-trigger':className||'ap-lamp-button','data-mode':mode,'aria-haspopup':'menu','aria-expanded':pop.open,'aria-busy':busy||undefined,
        'aria-label':label+'：'+name+(named?'':(globalThis.__dshTavernT?.("assetPackEntryUi.3feaf828") ?? "，更改")),title:named?undefined:name,disabled:busy||disabled,
        onClick:()=>pop.setOpen(!pop.open),onKeyDown:e=>{if(e.key==='ArrowDown'&&!pop.open){e.preventDefault();pop.setOpen(true);}}},
        h('span',{className:'ap-lamp-dot'}),named&&h('span',{className:'fork-inline-text'},name),named&&h(InlineGlyph,{name:'chevDown'})),
      pop.open?pop.layer({className:'fork-inline-pop ap-lamp-pop',role:'menu','aria-label':label,onKeyDown:inlineMenuKeys},
        (choices||(onOff?['on','off']:['constant','keyword','off'])).map(value=>h('button',{key:value,type:'button',role:'menuitemradio','aria-checked':mode===value,className:'fork-inline-option ap-lamp-opt','data-mode':value,onClick:()=>pick(value)},
          h('span',{className:'ap-lamp-dot'}),h('span',{className:'ap-lamp-opt-name'},words[value]),mode===value?h(Glyph,{name:'check'}):null))):null);
  }
  // the segmented LampSwitch is gone — every lamp is the LampMenu above.
  // Trigger words as removable chips plus an add field (Enter, comma or blur adds).
  // one add language — the field is a small dashed ＋ chip that opens into a text field while focused or holding a draft.
  // `split` / `validate` let a figure's 触发词 (aliases) use the same chips with their own rules.
  function KeywordChips({words,onChange,label=(globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"),split=splitKeywords,validate=keywordProblem}) {
    const [draft,setDraft]=React.useState(''),[error,setError]=React.useState('');
    function add(){if(!draft.trim())return;const next=[...new Set([...words,...split(draft)])],problem=validate(next);if(problem){setError(problem);return;}setError('');setDraft('');if(next.length!==words.length)onChange(next);}
    return h('div',{className:'ap-keys'},words.map(word=>h('span',{key:word,className:'ap-key'},word,h('button',{type:'button','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.1dc2f4d6", { p0: label, p1: word }) : ('删除'+label+' '+word)),onClick:()=>onChange(words.filter(w=>w!==word))},h(Glyph,{name:'close'})))),
      h('label',{className:'ap-key-add','data-draft':draft?true:undefined,title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.5e953141", { p0: label }) : ('添加'+label))},h(Glyph,{name:'plus'}),
        h('input',{className:'ap-key-input','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.5e953141", { p0: label }) : ('添加'+label)),value:draft,'aria-invalid':!!error||undefined,onChange:e=>{setDraft(e.target.value);setError('');},onKeyDown:e=>{if(e.key==='Enter'||e.key===','||e.key==='，'||(e.key==='、'&&split!==splitKeywords)){e.preventDefault();add();}},onBlur:add})),
      error&&h('span',{className:'ap-field-error',role:'alert'},error));
  }
  // Volume slider: the shared Slider (inline-field.js) in percent, 5% steps; saves when the drag ends. `onDraft`
  // follows the drag (live preview).
  function VolumeSlider({value,onCommit,onDraft,label=(globalThis.__dshTavernT?.("assetPackEntryUi.1aa999a5") ?? "音量"),className=''}) {
    return h(Slider,{className,label,min:0,max:100,step:5,value:Math.round(value*100),valueText:v=>v+'%',output:v=>v+'%',
      onChange:v=>onDraft?.(v/100),onCommit:v=>{if(Math.abs(v/100-value)>0.001)onCommit(v/100);}});
  }
  // the entry's 音量 sits in the player card, after the time — a speaker glyph,
  // a short slider and its (?) — instead of a full-width row. It is the gain applied whenever this sound plays in game.
  function PlayerVolume({value,onCommit,onDraft}) {
    return h('span',{className:'ap-player-volume'},h('span',{className:'ap-player-volume-icon','aria-hidden':true},h(Glyph,{name:value>0?'voice':'voiceOff'})),
      h(VolumeSlider,{value,onCommit,onDraft,className:'is-compact'}),
      entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.1aa999a5") ?? "音量"),(globalThis.__dshTavernT?.("assetPackEntryUi.f47b5141") ?? "这条素材在游戏里播放时的响度，试听也按它播放。舞台的总音量和分类音量在它之上生效。")));
  }
  // Right column of the pack modal for an entry: hero (16:9 background with 白天/黄昏/夜晚, music player, glyph tile)
  // and autosaved rows (blur / Enter). No 保存/取消, no internal ID.
  // the background picture slot. Empty: the dashed ✦ tile (opens the generation sheet — a
  // background needs a description first) and the upload badge. Filled: a quiet ✦ disc in the corner. A request in
  // flight shows on the slot itself (spinner, the candidate with its ring, ⚠); a click opens its sheet.
  // An entry without its picture / audio yet (新建条目): the dashed picture area (16:9) or player strip with its quiet
  // actions — 「上传图片」 / 「上传音频」 and, where generation exists (a background), 「生成」. Nothing here is a warning: the
  // entry is saved as it is and the stage leaves it out until it has its file. `onFile(file)` returns the upload's promise.
  function MediaEmpty({audio=false,onFile,onGenerate,onError}) {
    const input=React.useRef(null),[working,setWorking]=React.useState(false);
    const take=file=>{setWorking(true);onError?.('');Promise.resolve(onFile(file)).catch(e=>onError?.(errorText(e))).finally(()=>setWorking(false));};
    return h('div',{className:'ap-media-drop'+(audio?' is-audio':''),role:'group','aria-label':audio?(globalThis.__dshTavernT?.("assetPackEntryUi.461189f1") ?? "音频"):(globalThis.__dshTavernT?.("common.be8da62e") ?? "图片"),'data-busy':working||undefined},
      working?h(Spinner,{key:'upload'}):h('span',{className:'ap-media-drop-actions'},
        onFile&&h(Button,{className:'ap-media-drop-action',onClick:()=>input.current?.click?.()},h(Glyph,{name:'upload'}),audio?(globalThis.__dshTavernT?.("assetPackEntryUi.cf000863") ?? "上传音频"):(globalThis.__dshTavernT?.("assetPackEntryUi.59b308c8") ?? "上传图片")),
        onGenerate&&h(Button,{className:'ap-media-drop-action',onClick:onGenerate},h(Glyph,{name:'spark'}),(globalThis.__dshTavernT?.("common.4aa23063") ?? "生成"))),
      onFile&&h('input',{ref:input,type:'file',hidden:true,tabIndex:-1,accept:audio?AUDIO_ACCEPT:IMAGE_ACCEPT,'aria-label':audio?(globalThis.__dshTavernT?.("assetPackEntryUi.0591da90") ?? "选择音频"):(globalThis.__dshTavernT?.("common.18104edf") ?? "选择图片"),
        onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)take(file);}}));
  }
  function BackgroundSlot({packId,asset,hash,gen,onUpload,onError,picture,timeSwitch}) {
    const target={packId,kind:'background',assetId:asset.id},job=gen.jobFor(target),pend=gen.pending[genKey(target)];
    React.useEffect(()=>{if(!asset.media)gen.open();},[asset.media]);
    const state=pend||job?.status==='running'?'running':['candidate','save_failed'].includes(job?.status)?'candidate':job?.status==='failed'?'failed':null;
    const mark=state==='running'?h(Spinner,{key:'gen',fill:true}):state==='candidate'?h(CandidateArt,{gen,jobId:job.jobId,className:'ap-gen-img'}):state==='failed'?h(Glyph,{name:'warning'}):null;
    const aria={running:(globalThis.__dshTavernT?.("assetPackEntryUi.9a4e3095") ?? "背景图：正在生成"),candidate:(globalThis.__dshTavernT?.("assetPackEntryUi.a41d7ce3") ?? "背景图：有新图待选"),failed:(globalThis.__dshTavernT?.("assetPackEntryUi.858295f7") ?? "背景图：生成失败")}[state];
    // no picture and no request: the empty picture area (上传图片 · 生成).
    if(!hash&&!state)return h('div',{className:'ap-hero-wrap'},h(MediaEmpty,{onFile:onUpload,onGenerate:()=>gen.openSheet(target),onError}),timeSwitch);
    return h('div',{className:'ap-hero-wrap','data-gen':state||undefined},
      hash?picture:h('button',{type:'button',className:'ap-hero ap-gen-hero','data-state':state||'empty','aria-label':aria||(globalThis.__dshTavernT?.("assetPackEntryUi.50c144e8") ?? "生成背景图"),title:state?(job?.error?.message||undefined):(globalThis.__dshTavernT?.("assetPackEntryUi.50c144e8") ?? "生成背景图"),onClick:()=>gen.openSheet(target)},
        mark||h(Glyph,{name:'spark'}),state==='candidate'&&h('span',{className:'ap-gen-dot','aria-hidden':true})),
      hash&&h('button',{type:'button',className:'ap-hero-gen','data-state':state||undefined,'aria-label':aria||(globalThis.__dshTavernT?.("assetPackEntryUi.cbdf2d15") ?? "重新生成背景图"),title:state?(job?.error?.message||(globalThis.__dshTavernT?.("assetPackEntryUi.49779978") ?? "点开查看")):(globalThis.__dshTavernT?.("assetPackEntryUi.cbdf2d15") ?? "重新生成背景图"),onClick:()=>gen.openSheet(target)},
        mark||h(Glyph,{name:'spark'}),state==='candidate'&&h('span',{className:'ap-gen-dot','aria-hidden':true})),
      !hash&&!state&&onUpload&&h(SlotUpload,{label:(globalThis.__dshTavernT?.("assetPackEntryUi.6d1f9428") ?? "上传背景图"),onFile:onUpload}),timeSwitch);
  }
  // a widget's look is per pack. With a card open, the entry's ⋯ offers
  // 「复制到本卡素材包」 (copyWidgetToCardPack): a pack this card already uses (绿灯) or a new one, which the copy turns on for
  // the card. Success opens the copy. A card that changed meanwhile keeps the copied pack; the user is told to turn it on.
  // The RPC error carries copiedPack; over the wire only its message may survive ("… (copied pack: <id>)").
  function copiedPackOf(error){
    if(error?.copiedPack?.packId)return error.copiedPack;
    const match=/copied pack: ([0-9a-f-]{36})/i.exec(String(error?.message||''));
    return match?{packId:match[1]}:null;
  }
  // 删除单条素材 — the name row's ⋯ › 删除… on every kind (背景 / CG / 物品 / 音乐 / 音效 / 环境音 / 模组 / 舞台皮肤 …). remove(kind, id) is
  // the one CAS write (PackModal removeEntry). A just-created entry nothing has been put into (no file, no 触发词, no 使用情景)
  // is removed at once; anything else asks first. Returns close => MenuItem, so a kind's own menu (替换媒体…, 复制…) can list it.
  const entryIsBlank=asset=>asset.pendingMedia===true&&asset.media==null&&!asset.variants&&!asset.directorNote&&!asset.recall?.keywords?.length;
  function entryRemoveItem({asset,pack,remove,ask,onError}) {
    const run=()=>Promise.resolve(remove(asset.kind,asset.id)).catch(e=>onError(errorText(e)));
    return close=>h(MenuItem,{key:'remove',danger:true,onClick:()=>{close();if(entryIsBlank(asset))run();
      else askDelete(ask,'asset-entry',{title:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除")+(kinds[asset.kind]||(globalThis.__dshTavernT?.("common.75e00c77") ?? "素材"))+'「'+asset.name+'」？',body:(globalThis.__dshTavernT?.("common.535ac652") ?? "从素材包「")+pack.manifest.name+(globalThis.__dshTavernT?.("assetPackEntryUi.1b132fe6") ?? "」中删除它和它的文件，")+(asset.kind==='skins'?(globalThis.__dshTavernT?.("assetPackEntryUi.df137e07") ?? "以它为默认舞台皮肤的卡改回经典皮肤。"):(globalThis.__dshTavernT?.("assetPackEntryUi.66c3f091") ?? "用到它的卡会少掉这条素材，不会自动换成别的。")),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},run);}},(globalThis.__dshTavernT?.("common.fd45f58a") ?? "删除…"));
  }
  function EntryMoreMenu({asset,busy,items}) {
    return h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: asset.name }) : (asset.name+' 操作')),className:'ap-entry-menu',trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.6b8c4d2e", { p0: asset.name }) : ('更多操作 '+asset.name)),'aria-expanded':open,disabled:busy,onClick:toggle}),content:close=>items(close)});
  }
  function WidgetCopyMenu({card,pack,asset,extra,onCopied,onError}) {
    const [copying,setCopying]=React.useState(false),[busy,setBusy]=React.useState(false);
    const bound=card.ext.assetBindings.boundPackIds,targets=(card.packs||[]).filter(p=>p?.manifest&&bound.includes(p.manifest.id)&&p.manifest.id!==pack.manifest.id);
    async function copy(target){
      setBusy(true);onError('');
      const ref={packId:pack.manifest.id,kind:'widgets',assetId:asset.id};
      try{
        const result=await card.writer.cardOp(async revision=>card.binding.rpc('copyWidgetToCardPack',{path:card.path,expectedRevision:revision,ref,
          target:target.packId?{packId:target.packId,expectedRevision:(await card.binding.service.getPackSnapshot({packId:target.packId})).revision}:{newPackName:target.name}}),
          {retry:error=>!copiedPackOf(error)});
        const toId=result?.copy?.copied?.find(row=>row.kind==='widgets'&&row.fromId===asset.id)?.toId||asset.id;
        onCopied(result.copy.packId,toId);
      }catch(error){
        const copied=copiedPackOf(error);
        onError(copied?(globalThis.__dshTavernT?.("assetPackEntryUi.0753332f") ?? "已复制到")+(target.name?'「'+target.name+'」':(globalThis.__dshTavernT?.("assetPackEntryUi.83adceb5") ?? "新素材包"))+(globalThis.__dshTavernT?.("assetPackEntryUi.e639cbd8") ?? "，但这张卡刚被别处改过，没能设为本卡使用。请在素材包列表里把它设为本卡（绿灯）。"):
          error?.code==='UNBOUND_PACK'?(globalThis.__dshTavernT?.("assetPackEntryUi.f17ab334") ?? "只能复制到这张卡已在用的素材包"):errorText(error),copied?.packId);
      }finally{setBusy(false);}
    }
    return h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: asset.name }) : (asset.name+' 操作')),className:'ap-entry-menu',trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.6b8c4d2e", { p0: asset.name }) : ('更多操作 '+asset.name)),'aria-expanded':open,disabled:busy,onClick:()=>{setCopying(false);toggle();}}),
      content:close=>copying?h(PackTargetMenu,{packs:targets,exclude:pack.manifest.id,close,onPick:copy}):
        h(React.Fragment,null,h(MenuItem,{onClick:()=>setCopying(true)},h(Glyph,{name:'copy'}),h('span',null,(globalThis.__dshTavernT?.("assetPackEntryUi.2631ccfd") ?? "复制到本卡素材包…"))),extra&&extra(close))});
  }
  // one 演出风格 — 名称 (the title), 状态 (启用 / 关闭) and 正文 (an inline field
  // that keeps line breaks), each saved as it is committed. No hero, 触发词 or 详情: nothing reads them for a style.
  // A new style is saved at once (新建条目) with empty text and 关闭; the director gets nothing from it until it has text.
  // The ⋯ menu deletes it after a confirmation.
  const STYLE_TEXT_MAX=2000;
  // The pack's own rule (manifest.js): at most 2000 code points, no control character but line breaks and tabs. Empty
  // text is allowed (library contract for blank entries).
  const styleTextProblem=value=>chars(value)>STYLE_TEXT_MAX?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.c38a0985", { p0: STYLE_TEXT_MAX }) : ('正文最多 '+STYLE_TEXT_MAX+' 字')):/[\u0000-\u0008\u000b-\u001f\u007f]/.test(value)?(globalThis.__dshTavernT?.("assetPackEntryUi.9ad026c7") ?? "正文不能包含控制字符"):'';
  // ack ({parent, onBack}, a phone's detail) puts the sub-page ‹ at the start of
  // the name row, which then leads the page (the name is the page title, as on a figure's top bar).
  function StyleDetail({pack,asset,commit,remove,busy,back=null}) {
    const [error,setError]=React.useState(''),[confirm,setConfirm]=React.useState(null);
    const name=asset.name,on=asset.enabled!==false;
    const [variantChoice,setVariant]=React.useState(undefined),selected=asset.variants&&(assetVariantRow(asset.variants,variantChoice)||assetVariantRow(asset.variants));
    const content=selected?selected.content:asset;
    const write=update=>{setError('');return inlineWrite(commit('directions',asset.id,update),e=>setError(errorText(e)));};
    const askRemove=()=>askDelete(setConfirm,'asset-entry',{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.3fb16a8d", { p0: asset.name }) : ('删除演出风格「'+asset.name+'」？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.5a2bacbd", { p0: pack.manifest.name }) : ('从素材包「'+pack.manifest.name+'」中删除，用到这个素材包的卡都不再发送它。')),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},()=>remove(asset.id));
    const menu=remove&&h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: asset.name }) : (asset.name+' 操作')),className:'ap-entry-menu',trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.6b8c4d2e", { p0: asset.name }) : ('更多操作 '+asset.name)),'aria-expanded':open,disabled:busy,onClick:toggle}),
      content:close=>h(MenuItem,{danger:true,onClick:()=>{close();askRemove();}},(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))});
    return h('div',{className:'ap-detail-pane ap-style-detail','data-disabled':!on||undefined},h(ErrorBox,{error}),
      h('div',{className:'ap-detail-title'+(back?' ap-subhead':'')},back&&h(SubpageBack,back),h(TitleEdit,{label:(globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"),nameKey:asset.id,value:name,validate:v=>!v.trim()?(globalThis.__dshTavernT?.("common.ca898456") ?? "名称不能为空"):chars(v)>256?(globalThis.__dshTavernT?.("common.a1a47436") ?? "名称最多 256 字"):'',
        onCommit:v=>write(c=>({...c,name:v.trim()}))}),menu||null),
      h(InlineGrid,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.5c4234a8", { p0: name }) : (name+' 设置')),columns:1,pencil:true,className:'ap-entry-fields'},
        h(InlineRow,{label:(globalThis.__dshTavernT?.("common.62e951a6") ?? "状态"),help:entryHelp((globalThis.__dshTavernT?.("common.62e951a6") ?? "状态"),LAMPLESS_HELP.directions)},
          h(LampMenu,{mode:on?'on':'off',onOff:true,named:true,label:(globalThis.__dshTavernT?.("common.62e951a6") ?? "状态"),onChange:mode=>write(c=>setEntryLamp(c,mode))})),
        h(InlineField,{key:selected?'variant:'+selected.id:'body',kind:'text',multiline:true,lines:true,label:(globalThis.__dshTavernT?.("common.a0d95bc3") ?? "正文"),className:'ap-style-text-field',placeholder:(globalThis.__dshTavernT?.("assetPackEntryUi.ce8a1302") ?? "写给导演的演出要求"),value:content.text||'',
          help:entryHelp((globalThis.__dshTavernT?.("common.a0d95bc3") ?? "正文"),(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.16cea61e", { p0: STYLE_TEXT_MAX }) : ('原样发给导演。Enter 保存，Shift+Enter 换行，最多 '+STYLE_TEXT_MAX+' 字。'))),validate:styleTextProblem,
          onCommit:v=>write(c=>c.variants?{...c,variants:{...c.variants,entries:c.variants.entries.map(row=>row.id===selected.id?{...row,content:{text:v}}:row)}}:{...c,text:v})}),
        // a 演出风格 offers no 「＋ 变体」 (variants are not a style concept); a stored table still shows below.
        remarkField({value:asset.remark,onCommit:v=>write(c=>withRemark(c,v))})),
      h(EntryVariants,{asset,selected,onSelect:setVariant,write,busy,onError:setError}),
      confirm&&h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(null)}));
  }
  // `card` (the open card's context, or null) only adds the widget ⋯ copy action;
  // per-card widget settings are gone. `onOpenPack(packId, kind, itemId)` opens another pack at an item.
  const entryHelp=(label,text)=>text?h(Help,{text,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: label }) : (label+' 说明'))}):null;
  function EntryDetail({binding,pack,packs=[],asset,commit,audio,gen,uploadBackground,uploadVariant,card=null,onOpenPack,onCategory,remove,busy,back=null,fresh=false}) {
    const packId=pack.manifest.id,kind=asset.kind,[error,setError]=React.useState(''),lampless=LAMPLESS_KINDS.includes(kind),stateless=STATELESS_KINDS.includes(kind);
    // ⋯ › 删除… on every kind's name row (entryRemoveItem); the confirmation dialog it opens is this one.
    const [confirm,setConfirm]=React.useState(null);
    const removeItem=remove&&entryRemoveItem({asset,pack,remove,ask:setConfirm,onError:message=>setError(message)});
    const write=(update,target)=>{setError('');return inlineWrite(commit(kind,asset.id,update),e=>setError(targetSaveError(target,errorText(e))));};
    const [copyIssue,setCopyIssue]=React.useState(null);
    const copyMenu=kind==='widgets'&&card?.writer?.cardOp&&card.path&&card.ext?.assetBindings&&h(WidgetCopyMenu,{card,pack,asset,extra:removeItem,
      onCopied:(packId,itemId)=>{setCopyIssue(null);onOpenPack?.(packId,'widgets',itemId);},onError:(text,packId)=>setCopyIssue(text?{text,packId}:null)});
    const [variantChoice,setVariant]=React.useState(undefined),selected=asset.variants&&(assetVariantRow(asset.variants,variantChoice)||assetVariantRow(asset.variants));
    const content=selected?selected.content:asset,view={...asset,...content};delete view.variants;
    const document=selected?pack.variantDocuments?.[kind+'/'+asset.id]?.[selected.id]:pack[kind]?.[asset.id];
    const hash=content.media;
    const writeContent=update=>write(current=>current.variants?{...current,variants:{...current.variants,entries:current.variants.entries.map(row=>row.id===selected.id?{...row,content:update(row.content)}:row)}}:update(current),selected?.name);
    const status=audio.state?.id===kind+'/'+asset.id?audio.state:null,pct=status?.duration?Math.min(100,100*status.time/status.duration):0;
    const timeSwitch=null;
    // a 背景 / 物品 picture opens the shared viewer on a click.
    const [big,setBig]=React.useState(false);
    const enlarge=node=>h('button',{type:'button',className:'ap-hero-view','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.c75fe0da", { p0: asset.name }) : ('查看大图 '+asset.name)),title:(globalThis.__dshTavernT?.("common.c09b5207") ?? "查看大图"),onClick:()=>setBig(true)},node);
    const picture=hash&&enlarge(h(Thumb,{key:hash,binding,packId,hash,label:asset.name,className:'ap-hero'}));
    // an entry (or the previewed variant) still without its file (新建条目) offers the upload in the hero's place.
    const blank=!hash,attach=blank&&uploadVariant?(file=>uploadVariant(kind,asset.id,selected?.id,file)):null;
    const attachBackground=asset.variants?attach:blank&&uploadBackground?(file=>uploadBackground(asset.id,file)):null;
    const hero=kind==='backgrounds'?(gen&&!asset.variants?h(BackgroundSlot,{packId,asset,hash,gen,picture,timeSwitch,onError:setError,onUpload:uploadBackground&&(file=>uploadBackground(asset.id,file))}):
        h('div',{className:'ap-hero-wrap'},picture||(attachBackground?h(MediaEmpty,{onFile:attachBackground,onError:setError}):h('span',{className:'ap-hero','data-empty':true})),timeSwitch)):
      AUDIO_KINDS.includes(kind)&&attach?h(MediaEmpty,{audio:true,onFile:attach,onError:setError}):
      AUDIO_KINDS.includes(kind)?h('div',{className:'ap-player','data-kind':kind,'data-playing':status?.status==='playing'||undefined},h(PlayButton,{audio,asset:view,big:true}),
        // the card has no title of its own — the pane's name heading above it is the one name.
        h('div',{className:'ap-player-main'},h('div',{className:'ap-progress',role:'progressbar','aria-label':(globalThis.__dshTavernT?.("assetPackEntryUi.7a5c0fd3") ?? "播放进度"),'aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':Math.round(pct)},h('span',{style:{width:pct+'%'}})),
          h('div',{className:'ap-player-foot'},h('span',{className:'ap-player-time'},playTime(status?.time||0)+' / '+playTime(status?.duration)),
            h(PlayerVolume,{value:entryVolume(content),onDraft:v=>audio.level?.(view,v),onCommit:v=>writeContent(c=>({...c,volume:v}))})))):
      kind==='skins'?h(SkinSample,{skin:document,label:asset.name,className:'ap-hero'}):
      // an 物品 previews its own picture (the list thumbnail's image), whole.
      ['props'].includes(kind)?h('div',{className:'ap-hero-wrap'},hash?enlarge(h(Thumb,{key:hash,binding,packId,hash,label:asset.name,className:'ap-hero ap-item-hero'})):attach?h(MediaEmpty,{onFile:attach,onError:setError}):h('span',{className:'ap-hero','data-empty':true})):
      h('div',{className:'ap-hero-glyph','data-kind':kind},h(KindIcon,{kind}));
    const note=asset.directorNote||'';
    const keywordSuggest=React.useMemo(()=>entryWordCandidates(pack,kind,a=>a.recall?.keywords),[pack,kind]);
    const categorySuggest=React.useMemo(()=>entryWordCandidates(pack,kind,a=>a.kind==='sfx'?[]:assetTags.ancestors(a.category),packs),[pack,packs,kind]);
    // a 计时器's 时间到演出组合 lists the 演出 of every installed pack, read in full; `packs` are the
    // list summaries, so this pack stands as the full document it is and the others holding 演出 are read by packDetail.
    const performancePacks=useFullPacksOfKinds(binding,kind==='timers'?(packs.length?packs:[pack]).map(p=>p?.manifest?.id===packId?pack:p):[],['performances']);
    // on a phone (ack) the name row carries the sub-page ‹ and leads the page.
    const title=h('div',{className:'ap-detail-title'+(back?' ap-subhead':'')},back&&h(SubpageBack,back),h(TitleEdit,{label:(globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"),nameKey:asset.id,value:asset.name,validate:v=>!v.trim()?(globalThis.__dshTavernT?.("common.ca898456") ?? "名称不能为空"):chars(v)>256?(globalThis.__dshTavernT?.("common.a1a47436") ?? "名称最多 256 字"):'',onCommit:v=>write(c=>({...c,name:v.trim()}))}),
        copyMenu||((!asset.variants&&!!hash&&VARIANT_MEDIA_KINDS.includes(kind)&&uploadVariant)?h(MediaReplaceMenu,{asset,busy,onError:setError,extra:removeItem,upload:(id,file)=>uploadVariant(kind,asset.id,id,file)}):removeItem&&h(EntryMoreMenu,{asset,busy,items:removeItem})));
    // on every size the name row leads the pane, above the preview / player,
    // and is the only place the name is shown (the player card dropped its own title).
    return h('div',{className:'ap-detail-pane','data-disabled':asset.enabled===false||undefined},title,h(ErrorBox,{error}),hero,
      // a 其他 entry is one folder (another folder is another entry): no 变体 table.
      kind!=='other'&&h(EntryVariants,{always:true,binding,packId,asset,selected,onSelect:id=>{audio.stop();setVariant(id);},write,busy,upload:uploadVariant&&((id,file)=>uploadVariant(kind,asset.id,id,file)),onError:setError}),
      copyIssue&&h('div',{role:'alert',className:'ap-alert ap-hint-chip'},'\u26a0 ',copyIssue.text,copyIssue.packId&&onOpenPack&&h(Button,{onClick:()=>onOpenPack(copyIssue.packId,'widgets')},(globalThis.__dshTavernT?.("assetPackEntryUi.9b75ccb9") ?? "打开副本"))),
      // the settings are one column of inline rows — 「label value」, the
      // value read as text and edited in place (InlineField); switches, the slider and the 详情 text sit in the same rows.
      h(InlineGrid,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.5c4234a8", { p0: asset.name }) : (asset.name+' 设置')),columns:1,pencil:true,className:'ap-entry-fields'},
        // enabling is part of 触发策略 — 蓝灯 / 绿灯 / 关闭 (关闭 = enabled: false;
        // the lamp keeps its mode underneath), the separate 启用 switch is gone. Kinds the director never picks by lamp get
        // 启用 / 关闭 and no 触发词 (nothing reads them there).
        !stateless&&h(InlineRow,{label:lampless?(globalThis.__dshTavernT?.("common.62e951a6") ?? "状态"):(globalThis.__dshTavernT?.("common.8cde6460") ?? "触发策略"),help:entryHelp(lampless?(globalThis.__dshTavernT?.("common.62e951a6") ?? "状态"):(globalThis.__dshTavernT?.("common.8cde6460") ?? "触发策略"),lampless?LAMPLESS_HELP[kind]:BLUE_ONLY_HELP[kind]||(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.1e160e25", { p0: LAMP_HELP }) : (LAMP_HELP+' 关闭：这一条不再用于舞台。')))},
          h(LampMenu,{mode:entryLamp(asset,lampless),onOff:lampless,choices:lampChoices(kind),named:true,label:lampless?(globalThis.__dshTavernT?.("common.62e951a6") ?? "状态"):(globalThis.__dshTavernT?.("common.8cde6460") ?? "触发策略"),onChange:mode=>write(c=>setEntryLamp(c,mode))})),
        !lampless&&!UNDIRECTED_KINDS.includes(kind)&&triggerFields({value:asset.recall.keywords,suggest:keywordSuggest,fresh:fresh&&asset.enabled===false,
          onCommit:keywords=>write(c=>applyEntryFields(c,{recall:{keywords},top:{}}))}),
        // 详情 is an inline multi-line field (no underline, no grip, grows with
        // its text, one paragraph like the stored note); no counter — only the over-limit message.
        // 使用情景: a 「＋ 使用情景」 chip while empty (owner 12-20), like 备注.
        !UNDIRECTED_KINDS.includes(kind)&&h(InlineField,{kind:'text',multiline:true,label:NOTE_LABEL,className:'ap-note-field',hideEmpty:true,help:entryHelp(NOTE_LABEL,NOTE_HELP[kind]),placeholder:NOTE_PLACEHOLDER,value:note,
          validate:v=>chars(v)>300?(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.a9e5ac1c", { p0: NOTE_LABEL }) : (NOTE_LABEL+'最多 300 字')):'',onCommit:v=>write(c=>({...c,directorNote:v}))}),
        kind==='other'&&h(InlineRow,{label:'文件夹',help:entryHelp('文件夹','卡的插件用 tavernUi.packAssetUrl({packId, assetId, path}) 按文件夹里的相对路径读取这些文件。')},otherFolderText(pack,asset)),
        remarkField({value:asset.remark,onCommit:v=>write(c=>withRemark(c,v))}),
        // 画风: what a background drawn here paints in, from where (the pack's menu; asset-pack-style-ui.js).
        kind==='backgrounds'&&gen&&h(GenStyleLine,{uses:['background'],row:true}),
        kind==='performances'&&h(InlineField,{kind:'menu',label:(globalThis.__dshTavernT?.("common.b13d33a5") ?? "背景"),value:content.background||'',
          help:entryHelp((globalThis.__dshTavernT?.("common.b13d33a5") ?? "背景"),(globalThis.__dshTavernT?.("assetPackEntryUi.b0e37e7a") ?? "演出期间覆盖场景背景，结束后恢复；没有图片的背景不生效。")),
          options:[{value:'',label:(globalThis.__dshTavernT?.("assetPackEntryUi.2bbd87b3") ?? "不覆盖")},...pack.manifest.assets.filter(a=>a.kind==='backgrounds').map(a=>({value:a.id,label:a.name}))],
          onCommit:v=>writeContent(c=>{const next={...c};if(v)next.background=v;else delete next.background;return next;})}),
        // a 计时器 entry's own settings - story countdown or reply deadline, seconds, the plate label, a reply's fallback words and the timeup performance.
        ...(kind==='timers'?timerEntryFields({content,variantId:selected?.id,performancePacks,entryHelp,writeContent}):[]),
        kind==='music'&&!!content.usage&&h(InlineField,{key:'usage:'+selected?.id,kind:'text',label:(globalThis.__dshTavernT?.("assetPackEntryUi.7c49c8f2") ?? "用途"),help:entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.7c49c8f2") ?? "用途"),(globalThis.__dshTavernT?.("assetPackEntryUi.c565e9c4") ?? "这首曲子的用途笔记，不发给导演。")),value:content.usage||'',onCommit:v=>writeContent(c=>({...c,usage:v}))}),
        kind==='ambience'&&h(InlineRow,{label:(globalThis.__dshTavernT?.("assetPackEntryUi.40d9cb2d") ?? "循环播放")},h('label',{className:'ap-inline-switch'},h(Switch,{bare:true,label:(globalThis.__dshTavernT?.("assetPackEntryUi.40d9cb2d") ?? "循环播放"),checked:content.loop!==false,onChange:on=>writeContent(c=>({...c,loop:on}))}))), // the one switch
        // 标签 (stored as `category`, an array of full paths) is one chip per tag; a click filters the
        // list by that tag (and the tags under it). Removing every chip stores [].
        kind==='sfx'?h(InlineField,{kind:'menu',label:(globalThis.__dshTavernT?.("assetPackEntryUi.bf6dc217") ?? "音效分类"),value:asset.category||'',options:[{value:'',label:(globalThis.__dshTavernT?.("assetPackEntryUi.b28f13ea") ?? "未分类")},...Object.entries(audioCategories).map(([value,label])=>({value,label}))],
          help:entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.bf6dc217") ?? "音效分类"),(globalThis.__dshTavernT?.("assetPackEntryUi.d4ad8c8c") ?? "本轮有本卡同类音效时，不再给导演全局包的同类音效；不改变灯态。")),
          onCommit:value=>write(c=>applyEntryFields(c,{recall:{},top:{category:value}}))}):h(InlineField,{kind:'chips',label:(globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签"),className:'ap-category-chips',hideEmpty:true,help:entryHelp((globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签"),CATEGORY_HELP),addLabel:(globalThis.__dshTavernT?.("assetPackEntryUi.df06c7a7") ?? "添加标签"),value:categoryTags(asset.category),suggest:categorySuggest,
          split:splitTags,validate:tagsProblem,onPick:onCategory&&(word=>onCategory(word)),
          onCommit:list=>write(c=>applyEntryFields(c,{recall:{},top:{category:assetTags.normalize(list)}}))}),
        // an 物品's 库存标识 (shared by its variants) links it to the 背包 row with the same id.
        kind==='props'&&h(InlineField,{kind:'text',label:(globalThis.__dshTavernT?.("assetPackEntryUi.18df927b") ?? "库存标识"),hideEmpty:true,help:entryHelp((globalThis.__dshTavernT?.("assetPackEntryUi.18df927b") ?? "库存标识"),INVENTORY_ID_HELP),value:asset.inventoryId||'',maxLength:256,
          onCommit:v=>write(c=>{const next={...c},id=v.trim();if(id)next.inventoryId=id;else delete next.inventoryId;return next;})})),
      kind==='backgrounds'&&h(BackgroundStageTheme,{asset:view,onCommit:writeContent}),
      kind==='widgets'&&h(WidgetSettingsForm,{declaration:document,defaults:content.settingsDefaults,binding,packs:packs.length?packs:[pack],
        onChange:(key,_type,value)=>writeContent(current=>{const settingsDefaults={...current.settingsDefaults};if(_type)settingsDefaults[key]=value;else delete settingsDefaults[key];return {...current,settingsDefaults};}),
        onReset:()=>writeContent(current=>{const next={...current};delete next.settingsDefaults;return next;})}),
      confirm&&h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(null)}),
      big&&hash&&h(PackImageView,{binding,packId,hash,label:asset.name,onClose:()=>setBig(false)}));
  }

  // A table is an explicit authoring action; preview selection never writes or starts playback.
  function entryVariantTable(asset) {
    if(asset.variants)return asset.variants;
    const identity=new Set(['kind','id','name','enabled','recall','directorNote','remark','description','category','inventoryId','aliases','author','license','credits','extensions']);
    if(asset.kind==='cg')identity.delete('description');
    const content=Object.fromEntries(Object.entries(asset).filter(([key])=>!identity.has(key)));
    return {default:'base',entries:[{id:'base',name:['backgrounds','props','cg'].includes(asset.kind)?(globalThis.__dshTavernT?.("assetPackEntryUi.cd0f3ad8") ?? "原图"):(globalThis.__dshTavernT?.("assetPackEntryUi.d7e8972c") ?? "原版"),content}]};
  }
  function entryWithVariants(asset,variants) {
    const next={...asset};
    if(!asset.variants)for(const key of Object.keys(variants.entries[0].content))delete next[key];
    return {...next,variants};
  }
  // 「变体」 is one strip of chips — a small picture (picture kinds) and the
  // name per variant, ★ on the default, a dashed ＋ at the end. A click previews the variant in the hero above. The chip's
  // own menu (cellMenuTrigger: right click / Shift+F10 / the menu key, a tap on touch; and the ⋯ every chip always shows —
  //no width change on select / hover) holds 设为默认 / 重命名 / 替换媒体… / 前移 / 后移 / 删除…; a double click renames in place (Enter / blur
  // saves, Esc cancels). An entry without a table shows its one picture as 「原图」 (renaming it creates the table).
  // Backgrounds: while 白天 / 黄昏 / 夜晚 are missing, ＋ offers them (their ids pick the variant by time of day) and 新变体.
  const VARIANT_PICTURE_KINDS=['backgrounds','props'],VARIANT_MEDIA_KINDS=['backgrounds','props','music','sfx','ambience'];
  // ＋ 变体: a copy of the previewed variant (or of the entry's own content, which creates the table). A background missing
  // 白天 / 黄昏 / 夜晚 gets a menu of them and 新变体. `button(props)` draws the trigger (the strip's dashed ＋, the grid's chip).
  function VariantAdd({asset,selected,onSelect,write,busy,button}) {
    const rows=asset.variants?asset.variants.entries:entryVariantTable(asset).entries,full=rows.length>=256;
    const add=id=>write(entry=>{
      const next=entryVariantTable(entry),key=id||'v'+Date.now().toString(36)+(entrySerial++).toString(36);
      const row=selected?assetVariantRow(next,selected.id):assetVariantRow(next);
      const variants={...next,entries:[...next.entries,{id:key,name:ENTRY_TIMES[key]||(globalThis.__dshTavernT?.("assetPackEntryUi.19e08a59") ?? "新变体"),content:clone(row.content)}]};
      onSelect(key);return entryWithVariants(entry,variants);
    });
    const times=asset.kind==='backgrounds'?Object.entries(ENTRY_TIMES).filter(([id])=>!rows.some(row=>row.id===id)):[];
    if(!times.length||full)return button({disabled:busy||full,onClick:()=>add()});
    return h(Popover,{label:(globalThis.__dshTavernT?.("assetPackEntryUi.d7eed75a") ?? "添加变体"),float:true,className:'ap-variant-add-anchor',
      trigger:({toggle,open})=>button({'aria-haspopup':'menu','aria-expanded':open,disabled:busy,onClick:toggle}),
      content:close=>[...times.map(([id,name])=>h(MenuItem,{key:id,onClick:()=>{close();add(id);}},name)),h(MenuItem,{key:'new',onClick:()=>{close();add();}},(globalThis.__dshTavernT?.("assetPackEntryUi.19e08a59") ?? "新变体"))]});
  }
  // A media entry without a table replaces its one file from the name row's ⋯ (替换媒体…); with a table each chip has its own.
  function MediaReplaceMenu({asset,busy,upload,onError,extra}) {
    const input=React.useRef(null);
    return h(React.Fragment,null,
      h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: asset.name }) : (asset.name+' 操作')),className:'ap-entry-menu',trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.6b8c4d2e", { p0: asset.name }) : ('更多操作 '+asset.name)),'aria-expanded':open,disabled:busy,onClick:toggle}),
        content:close=>h(React.Fragment,null,h(MenuItem,{onClick:()=>{close();input.current?.click?.();}},(globalThis.__dshTavernT?.("assetPackEntryUi.1da0a05e") ?? "替换媒体…")),extra&&extra(close))}),
      h('input',{ref:input,type:'file',hidden:true,tabIndex:-1,accept:AUDIO_KINDS.includes(asset.kind)?AUDIO_ACCEPT:IMAGE_ACCEPT,
        onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)Promise.resolve(upload(undefined,file)).catch(error=>onError(errorText(error)));}}));
  }
  function EntryVariants({always,binding,packId,asset,selected,onSelect,write,busy,upload,onError}) {
    const input=React.useRef(null),target=React.useRef(null),[confirm,setConfirm]=React.useState(null),[renaming,setRenaming]=React.useState(null);
    // a media entry without a table shows its one file as 「原图」 with the ＋.
    const own=asset.variants,table=own||(always?entryVariantTable(asset):null);
    if(!table)return null;
    const rows=table.entries,current=selected||rows[0];
    const media=VARIANT_MEDIA_KINDS.includes(asset.kind),picture=VARIANT_PICTURE_KINDS.includes(asset.kind)&&!!binding;
    const save=action=>write(entry=>entryWithVariants(entry,editAssetVariantTable(entry.variants||entryVariantTable(entry),action)));
    const rename=(row,name)=>{setRenaming(null);const v=name.trim();if(!v||v===row.name)return;if(chars(v)>256){onError((globalThis.__dshTavernT?.("common.a1a47436") ?? "名称最多 256 字"));return;}save({type:'rename',id:row.id,name:v});};
    const replace=row=>{target.current=own?row.id:undefined;input.current?.click?.();};
    const askRemove=row=>askDelete(setConfirm,'asset-variant',{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.eccfe01b", { p0: row.name }) : ('删除变体「'+row.name+'」？')),body:(globalThis.__dshTavernT?.("assetPackEntryUi.6ef332ab") ?? "仅删除这个变体，保留条目与其它变体。"),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},()=>save({type:'remove',id:row.id}));
    const addControl=h(VariantAdd,{asset,selected,onSelect,write,busy,
      button:p=>h('button',{type:'button',className:'ap-cg-add-chip ap-variant-add','aria-label':(globalThis.__dshTavernT?.("assetPackEntryUi.d7eed75a") ?? "添加变体"),title:(globalThis.__dshTavernT?.("assetPackEntryUi.d7eed75a") ?? "添加变体"),...p},h(Glyph,{name:'plus'}))});
    const fileInput=media&&h('input',{ref:input,type:'file',hidden:true,tabIndex:-1,accept:AUDIO_KINDS.includes(asset.kind)?AUDIO_ACCEPT:IMAGE_ACCEPT,onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file&&upload)Promise.resolve(upload(target.current,file)).catch(error=>onError(errorText(error)));}});
    return h(StageSection,{title:(globalThis.__dshTavernT?.("assetPackEntryUi.d01eb626") ?? "变体"),meta:rows.length,foldKey:'entry-variants:'+asset.kind+'/'+asset.id},
      h('div',{className:'ap-variant-strip',role:'list','aria-label':(globalThis.__dshTavernT?.("assetPackEntryUi.d01eb626") ?? "变体")},
        rows.map((row,i)=>h(VariantChip,{key:row.id,binding,packId,row,picture,chosen:row.id===current?.id,isDefault:!!own&&rows.length>1&&row.id===table.default,first:i===0,last:i===rows.length-1,
          only:rows.length===1,inTable:!!own,busy,renaming:renaming===row.id,canReplace:media&&!!upload,
          onSelect:()=>onSelect(own?row.id:undefined),onRename:()=>setRenaming(row.id),onRenameDone:name=>rename(row,name),onRenameCancel:()=>setRenaming(null),
          onDefault:()=>save({type:'default',id:row.id}),onMove:delta=>save({type:'move',id:row.id,delta}),onReplace:()=>replace(row),onRemove:()=>askRemove(row)})),
        h('div',{role:'listitem',className:'ap-variant-cell'},addControl)),
      fileInput,
      confirm&&h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(null)}));
  }
  function VariantChip({binding,packId,row,picture,chosen,isDefault,first,last,only,inTable,busy,renaming,canReplace,onSelect,onRename,onRenameDone,onRenameCancel,onDefault,onMove,onReplace,onRemove}) {
    const [draft,setDraft]=React.useState(row.name),done=React.useRef(false);
    React.useEffect(()=>{if(renaming){setDraft(row.name);done.current=false;}},[renaming]);
    const finish=()=>{if(done.current)return;done.current=true;onRenameDone(draft);};
    const art=picture&&h('span',{className:'ap-variant-thumb'},row.content?.media?h(Thumb,{binding,packId,hash:row.content.media,label:row.name,className:'ap-variant-thumb-img'}):null);
    const star=isDefault&&h('span',{className:'ap-variant-star',role:'img','aria-label':(globalThis.__dshTavernT?.("common.c8d09cf9") ?? "默认"),title:(globalThis.__dshTavernT?.("common.c8d09cf9") ?? "默认")},h(Glyph,{name:'star'}));
    if(renaming)return h('div',{role:'listitem',className:'ap-variant-cell'},h('span',{className:'ap-variant-chip is-renaming','data-chosen':chosen||undefined,onBlur:finish},art,
      h(InlineAdd,{open:true,bare:true,label:(globalThis.__dshTavernT?.("assetPackEntryUi.0c41910a") ?? "变体名称"),value:draft,maxLength:256,inputClassName:'ap-variant-rename',onChange:setDraft,onConfirm:()=>{finish();return false;},onCancel:()=>{done.current=true;onRenameCancel();}}),star));
    return h('div',{role:'listitem',className:'ap-variant-cell'},h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.163284a3", { p0: row.name }) : ('变体「'+row.name+'」操作')),float:true,className:'ap-variant-anchor',
      trigger:({toggle,open})=>h('span',{className:'ap-variant-chip','data-chosen':chosen||undefined,'data-open':open||undefined},
        h('button',{type:'button',className:'ap-variant-pick','aria-pressed':chosen,'aria-label':row.name+(isDefault?(globalThis.__dshTavernT?.("common.b98bde85") ?? "（默认）"):''),title:row.name,
          ...cellMenuTrigger({open,toggle,onPrimary:onSelect,onMenu:onSelect}),onDoubleClick:e=>{e.preventDefault();if(open)toggle();onRename();}},
          art,h('span',{className:'ap-variant-name'},row.name),star),
        h('button',{type:'button',className:'ap-variant-more','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackEntryUi.163284a3", { p0: row.name }) : ('变体「'+row.name+'」操作')),title:(globalThis.__dshTavernT?.("common.f3ea6d34") ?? "操作"),tabIndex:-1,'aria-haspopup':'menu','aria-expanded':open,onClick:()=>{onSelect();toggle();}},h(Glyph,{name:'more'}))),
      content:close=>{const run=fn=>()=>{close();fn();};return [
        inTable&&!only&&h(MenuItem,{key:'default',disabled:isDefault||busy,onClick:run(onDefault)},h('span',null,(globalThis.__dshTavernT?.("common.536a009a") ?? "设为默认")),isDefault?h(Glyph,{name:'check'}):null),
        h(MenuItem,{key:'rename',disabled:busy,onClick:run(onRename)},(globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")),
        canReplace&&h(MenuItem,{key:'replace',disabled:busy,onClick:run(onReplace)},(globalThis.__dshTavernT?.("assetPackEntryUi.1da0a05e") ?? "替换媒体…")),
        inTable&&!first&&h(MenuItem,{key:'up',disabled:busy,onClick:run(()=>onMove(-1))},(globalThis.__dshTavernT?.("common.f5e0c132") ?? "前移")),
        inTable&&!last&&h(MenuItem,{key:'down',disabled:busy,onClick:run(()=>onMove(1))},(globalThis.__dshTavernT?.("common.1ef464f3") ?? "后移")),
        inTable&&!only&&h('span',{key:'sep',className:'ap-menu-sep',role:'separator'}),
        inTable&&!only&&h(MenuItem,{key:'remove',danger:true,disabled:busy,onClick:run(onRemove)},(globalThis.__dshTavernT?.("common.fd45f58a") ?? "删除…"))].filter(Boolean);}}));
  }
