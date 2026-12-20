// 舞台设置 — the per-card page of the 「Tavern 舞台」 tab.
// The page starts from the card: switches (基础设置, sounds included), the packs it uses, its characters; at the end, folded
// by default, the opening (skin, 主角, greetings) and the prompts of every stage. Every control saves at once through one serial queue (card CAS and pack
// CAS chained on the newest revision); there is no save bar.
// no 基础 / 高级 switch — one page; the old stored mode is ignored.
const STAGE_RETURN_KEY='dsh:settings-return', STAGE_TAB='dsh-tavern:bubbles';
// no 「双语配音」 switch — a figure whose voice language differs from the text gets its
// second line automatically (cardBubbleConfig / bubbleInstructionPreview).
const STAGE_CORE=['dialogue','voice','stage'];
const STAGE_ICONS={dialogue:'bubble',voice:'voice',stage:'stage'};
const VOICE_LANGUAGES=[['ja',(globalThis.__dshTavernT?.("common.cb145f80") ?? "日语")],['zh',(globalThis.__dshTavernT?.("common.7be2d2d2") ?? "中文")],['en',(globalThis.__dshTavernT?.("common.e2c72f15") ?? "英语")]];
// the director command toggles live only on 舞台模式 › 可用演出
// (asset-pack-engine-ui.js); a card has no command chips and its stored stage.dimensions is never read or written.

// ---------- Pure helpers (tests/card-stage-switch-ui.test.mjs) ----------
// 基础设置's switches are four-state like a mod's (全局开启 / 全局关闭 / 本卡开启 / 本卡关闭, ModSwitchTag): the global layer
// is the engine's stageToggles, the card layer this card's stage.switches ('on' / 'off'; a missing key follows the global
// switch). 对话气泡 / 舞台模式 are two independent rows whose card layer is the card's own declaration (stage.enabled
// for both, or the dialogue / stage pair; read through cardStageMode). Each resolves with the mods' own rule (modSwitchOn;
// the host: card-stage-settings.js effectiveCardStage).
// BGM / 音效 / 环境音 / 物品 / 演出组合 have no switch: they follow 舞台模式 (the host: effectiveCardStage, STAGE_FOLLOWERS).
const STAGE_SWITCH_DEFAULTS={dialogue:false,voice:true,stage:false};
const STAGE_DECLARED=['dialogue','stage'];
// The card layer of 对话气泡 / 舞台模式 (the host: cardStageChoice); a card that declares nothing follows the global switch.
function stageDeclared(stored,key) {
  const value=cardStageMode(stored)[key];
  return value===null?undefined:value?'on':'off';
}
function stageSwitchLayers(ext,engine) {
  const stored=ext?.stage||{},card={...(stored.switches||{})};
  for(const key of STAGE_DECLARED)card[key]=stageDeclared(stored,key);
  return {global:{...STAGE_SWITCH_DEFAULTS,...engine?.values?.stageToggles},card};
}
function stagePrefs(ext,engine) {
  const {global,card}=stageSwitchLayers(ext,engine);
  return {widgets:false,...(ext?.stage||{}),...Object.fromEntries(Object.keys(global).map(key=>[key,modSwitchOn(global[key],card[key])]))};
}
// What actually runs: every switch needs its upstream switches in effect.
function stageActive(prefs) { const dialogue=prefs.dialogue!==false; return {dialogue,voice:dialogue&&!!prefs.voice,stage:!!prefs.stage}; }
// Each row changes only its own card layer: 本卡开启 / 本卡关闭 sets it, a 全局 choice clears it. Both declared the same is the
// one author-facing stage.enabled; otherwise the dialogue / stage pair keeps each declared row.
function stageDeclarePatch(stored,changes) {
  const clear={enabled:undefined,dialogue:undefined,stage:undefined},next={};
  for(const key of STAGE_DECLARED)next[key]=Object.hasOwn(changes,key)?changes[key]:stageDeclared(stored,key);
  if(next.dialogue!==undefined&&next.dialogue===next.stage)return {...clear,enabled:next.dialogue==='on'};
  return {...clear,...Object.fromEntries(STAGE_DECLARED.map(key=>[key,next[key]===undefined?undefined:next[key]==='on']))};
}
// A card-layer change, `undefined` clearing the key (the switch follows the global one again). 对话气泡 / 舞台模式 write the
// card's declaration (stageDeclarePatch), never stage.switches.
function stageSwitchPatch(ext,changes) {
  const stored=ext?.stage||{},next={...(stored.switches||{})},declared={};
  for(const [key,value] of Object.entries(changes))(STAGE_DECLARED.includes(key)?declared:next)[key]=value;
  for(const key of Object.keys(next))if(next[key]===undefined||STAGE_DECLARED.includes(key))delete next[key];
  return stagePatch(ext,{switches:Object.keys(next).length?next:undefined,...(Object.keys(declared).length?stageDeclarePatch(stored,declared):{})});
}
// A stage patch replaces only card preferences; `undefined` removes an override.
function stagePatch(ext,changes) {
  const next={...(ext?.stage||{})};
  Object.assign(next,changes);
  for(const key of Object.keys(next))if(next[key]===undefined)delete next[key];
  return {stage:next};
}
// 「需要… · 去开启」: like a mod's dependency 「开启」, the missing switches become 本卡开启 (a switch that is on and only waits for
// 对话气泡 keeps its layer; the declared pair is always written).
function stageEnable(key,active,prefs) { return Object.fromEntries(stageMissing(key,active).filter(k=>STAGE_DECLARED.includes(k)||prefs[k]!==true).map(k=>[k,'on'])); }
// cards select packs; figure policy is authored in the library.
function emptyExtension() { return {schemaVersion:1,assetBindings:{boundPackIds:[]}}; }
// the packs whose entries 舞台设置 reads in full — lit for this card (全局 / 本卡:
// figures, skins, the opening pickers) or holding 模组 (the 模组 section) — in list order. Every other row stays a summary.
function stageDetailRows(rows,global,bound) {
  return rows.filter(row=>!row.error&&row.manifest&&(global.includes(row.manifest.id)||bound.includes(row.manifest.id)||packCount(row,'widgets')>0));
}
async function stageReadDetails(binding,rows) {
  return (await Promise.all(rows.map(async row=>{
    if(!row.summary)return row;
    try{return await loadPackDetail(binding,row);}
    catch(_){await new Promise(resolve=>setTimeout(resolve,300));}
    try{return await loadPackDetail(binding,row);}
    catch(error){console.warn('[dsh-tavern-stage] 读取素材包详情失败',row.manifest.id,error);return null;}
  }))).filter(pack=>pack?.manifest);
}
function unbindPatch(ext,packId) { return {assetBindings:{...ext.assetBindings,boundPackIds:ext.assetBindings.boundPackIds.filter(id=>id!==packId)}}; }
// Return intent shared with the 配音 panel (dsh-tavern-tts reads the same key, marks consumedBy and opens toTab).
function writeStageReturn(storage,{label,payload},now=Date.now()) {
  try { storage?.setItem(STAGE_RETURN_KEY,JSON.stringify({toTab:STAGE_TAB,label,payload,createdAt:now})); return true; } catch(_) { return false; }
}
// The destination half: an intent the 配音 panel has consumed (consumedBy) for this tab, page and card is taken (removed)
// once and gives its payload; anything else stays for its own reader. Ten minutes like the panel's own expiry.
function takeStageReturn(storage,page,cardPath,now=Date.now()) {
  try {
    const intent=JSON.parse(storage?.getItem(STAGE_RETURN_KEY)||'null');
    if(!intent?.consumedBy||intent.toTab!==STAGE_TAB||intent.payload?.page!==page||intent.payload.cardPath!==cardPath)return null;
    storage.removeItem(STAGE_RETURN_KEY);
    return now-intent.createdAt<600000?intent.payload:null;
  } catch(_) { return null; }
}
// ---------- Panel ----------
function StagePanel({binding,sessionId,cardPath,cardName,loading,nav,prompts}) {
  const [available,setAvailable]=React.useState(true),[view,setView]=React.useState('page');
  React.useEffect(()=>{setAvailable(true);return binding?.onUnavailable?.(()=>setAvailable(false));},[binding]);
  const ready=available&&binding?.service?.apiVersion===2, name=cardName||cardPath&&cardPath.split(/[\\/]/).pop().replace(/\.[^.]+$/,'');
  // 引擎设置 is a sub-page with the shared header (‹ 「返回舞台设置」 beside its
  // title, Esc too); coming back puts the focus on the 「舞台模式 ›」 it was opened from (stage mode entry).
  const engineReturn=React.useRef(false),takeEngineFocus=()=>{const value=engineReturn.current;engineReturn.current=false;return value;};
  // 素材与模组初筛 is a section of the 舞台模式 page; 提示词's ✎ opens that page at it
  // (engineFocus 'judge'; back just shows the page).
  const [engineFocus,setEngineFocus]=React.useState(null);
  if(view==='engine')return h('div',{className:'ap-ui ap-stage'},
    h(EnginePage,{binding,focus:engineFocus,onBack:()=>{engineReturn.current=!engineFocus;setView('page');}}));
  return h('div',{className:'ap-ui ap-stage'},
    // no page title — the tab already says 「舞台设置」 (kept for screen
    // readers only), so the content starts at the top.
    h('h2',{className:'ap-sr-only'},(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置")),
    loading?h(Loading,{shape:'fields'}):
    // the empty page's one phrase + its action (R18) — the card library, where cards
    // (and card ZIPs) are imported and opened.
    !cardPath?h('div',{className:'ap-stage-nocard'},h(EmptyState,{text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.0922b532") ?? "未打开人物卡"),icon:h(Glyph,{name:'card'})}),
      nav?.openTab&&h(Button,{className:'ap-manage',onClick:()=>nav.openTab('dsh-tavern:cards')},(globalThis.__dshTavernT?.("stageAssetPackCardUi.15b96440") ?? "打开人物卡库"))):
    h(StagePage,{key:cardPath,binding,ready,sessionId,path:cardPath,cardName:name,nav,prompts,onEngine:()=>{setEngineFocus(null);setView('engine');},takeEngineFocus,onJudge:()=>{setEngineFocus('judge');setView('engine');},onCommands:()=>{setEngineFocus('commands');setView('engine');}}));
}

// Serial writer: card patches (functions of the newest saved extension) and pack mutations
// share one queue so quick edits chain on fresh revisions. Pending card patches are applied optimistically
// on top of the last saved extension; a revision conflict re-reads once and re-applies the same intent.
function useStageWriter(binding,path,state,sessionId) {
  const store=React.useRef(null),queue=React.useRef(Promise.resolve()),[,bump]=React.useState(0),[status,setStatus]=React.useState('idle');
  // `rows` are the list summaries (every installed pack); `packs` the full documents
  // of the packs this page reads entries of (lit for this card, or holding 模组: stageDetailRows), read per pack by revision.
  if(state.value&&store.current?.loadedFrom!==state.value)store.current={loadedFrom:state.value,server:state.value.card,engine:state.value.engine,reading:state.value.reading,autoCast:state.value.autoCast,pending:[],layers:[],rows:state.value.packs.filter(p=>!p.error),
    packs:new Map(),asked:new Map()};
  const s=store.current,render=()=>bump(n=>n+1);
  const conflict=e=>e?.code==='REVISION_CONFLICT'||/REVISION_CONFLICT|Card changed/i.test(String(e?.message||''));
  const apply=(base,fn)=>({...base,...fn(base)});
  // Global-layer writes show at once like card writes: the unsaved patches sit on top of the last saved value and drop
  // away when their write settles (saved: the server value replaces them; failed: the page falls back to the saved value).
  const layered=(kind,base,merge)=>base&&s.layers.some(layer=>layer.kind===kind)?{...base,values:s.layers.reduce((values,layer)=>layer.kind===kind?merge(values,layer.patch):values,base.values??base)}:base;
  const mergeValues=(values,patch)=>({...values,...patch});
  const mergeEngine=(values,patch)=>{const next={...values,...patch};for(const key of ['dimensions','actionCaps','stageToggles'])if(key in patch)next[key]={...values[key],...patch[key]};return next;};
  const mergeReading=(reading,patch)=>({...reading,...patch,...(patch.narrator?{narrator:{...reading.narrator,...patch.narrator}}:{})});
  // job runs on the write queue; the patch is shown until it settles.
  function writeLayer(kind,patch,job){
    const layer={kind,patch};s.layers.push(layer);render();
    const done=enqueue(job).finally(()=>{s.layers=s.layers.filter(item=>item!==layer);render();});
    done.catch(()=>{});return done;
  }
  async function refetchCard(){const fresh=await readStageCard(binding,path);s.server=fresh;render();return fresh;}
  async function refetchRows(){const list=await loadPackRows(binding);s.rows=list.filter(p=>!p.error);render();return list;}
  // Mark revisions before awaiting so re-renders share the same bounded read.
  async function ensureDetails(){
    if(!s)return;const rows=stageDetailRows(s.rows,binding.globalEnabledPackIds||[],s.server?.extension?.assetBindings.boundPackIds||[])
      .filter(row=>row.summary?s.asked.get(row.manifest.id)!==row.revision:!s.packs.has(row.manifest.id));
    if(!rows.length)return;for(const row of rows)s.asked.set(row.manifest.id,row.revision);
    const revisions=new Map(rows.map(row=>[row.manifest.id,row.revision]));
    const details=await stageReadDetails(binding,rows);
    if(store.current!==s)return;
    for(const pack of details){
      const id=pack.manifest.id,revision=revisions.get(id);
      if(s.asked.get(id)===revision&&s.rows.some(row=>row.manifest.id===id&&row.revision===revision))s.packs.set(id,pack);
    }
    if(details.length)render();
  }
  async function refetchPacks(){const list=await refetchRows();await ensureDetails();return list;}
  // quiet: the caller says what failed where it happened (the 新人物 page's fields); the page head keeps no error for it.
  function enqueue(job,quiet=false){
    const run=queue.current.then(async()=>{setStatus('saving');const result=await job();setStatus('saved');return result;});
    queue.current=run.catch(async e=>{
      setStatus(quiet?'idle':{error:errorText(e)});
      if(s.server&&await refetchCard().catch(()=>undefined)===null&&e?.code==='NOT_FOUND')setStatus('idle');
    });
    return run;
  }
  return {status,
    get engine(){return s&&layered('engine',s.engine,mergeEngine);},
    global(patch,key='stageToggles'){
      return writeLayer('engine',{[key]:patch},async()=>{
        const save=engine=>binding.rpc('saveAssetEngineSettings',{expectedRevision:engine.revision,patch:{[key]:patch}});
        try{s.engine=await save(s.engine);}catch(e){if(!conflict(e))throw e;s.engine=await save(await binding.rpc('getAssetEngineSettings'));}
        render();return s.engine;
      });
    },
    // 自动素材's global layer: the stage's own settings section (getAutoCastSettings), {values:{enabled,level},revision}.
    get autoCast(){return s&&layered('autoCast',s.autoCast,mergeValues);},
    autoCastGlobal(patch){
      return writeLayer('autoCast',patch,async()=>{
        const save=current=>binding.rpc('saveAutoCastSettings',{expectedRevision:current.revision,patch});
        try{s.autoCast=await save(s.autoCast);}catch(e){if(!conflict(e))throw e;s.autoCast=await save(await binding.rpc('getAutoCastSettings'));}
        render();return s.autoCast;
      });
    },
    // 旁白配音's global layer lives in the tts plugin (tts.reading.narrator), written through its control call.
    get reading(){return s?.reading&&s.layers.some(layer=>layer.kind==='reading')?s.layers.reduce((reading,layer)=>layer.kind==='reading'?mergeReading(reading,layer.patch):reading,s.reading):s?.reading;},
    setReading(patch){
      return writeLayer('reading',patch,async()=>{
        if(!binding.tts)throw new Error((globalThis.__dshTavernT?.("assetPackVoiceUi.69ae3e28") ?? "配音插件未启用"));
        s.reading=await binding.tts.call('setReading',patch);render();return s.reading;
      });
    },
    get card(){return s?.server;},
    get extension(){if(!s?.server)return null;const base=s.server.extension;return s.pending.length?s.pending.reduce(apply,base||emptyExtension()):base||null;},
    get revision(){return s?.server?.revision;},
    get packs(){return s?s.rows:[];},
    pack(id){return s?.packs.get(id);},
    ensureDetails,
    write(makePatch,{retryConflict=true}={}){
      s.pending.push(makePatch);render();
      return enqueue(async()=>{
        const attempt=async()=>{const saved=await binding.rpc('saveCardAssetBindings',{path,expectedRevision:s.server.revision,patch:makePatch(s.server.extension||emptyExtension())});s.server={...s.server,...saved};return saved;};
        try{try{return await attempt();}catch(e){if(!retryConflict||!conflict(e))throw e;await refetchCard();return await attempt();}}
        finally{s.pending=s.pending.filter(fn=>fn!==makePatch);render();}
      });
    },
    // a card RPC of its own (setCardVariableBinding, copyWidgetToCardPack, …) on the same
    // queue: fn(expectedRevision) → result; a revision conflict re-reads once and retries when `retry(error)` allows it.
    // The card is re-read afterwards so the next write starts from the new revision.
    cardOp(fn,{retry=()=>true}={}){
      return enqueue(async()=>{
        let result;
        try{result=await fn(s.server.revision);}
        catch(e){if(!conflict(e)||!retry(e))throw e;await refetchCard();result=await fn(s.server.revision);}
        await refetchCard();return result;
      });
    },
    // fn(snapshot) → pack mutation {snapshot,...}; the newest snapshot is kept for the next write.
    packOp(packId,fn,{quiet=false}={}){
      return enqueue(async()=>{
        const attempt=async()=>{let snapshot=s.packs.get(packId);if(!snapshot){snapshot=await binding.service.getPackSnapshot({packId});s.packs.set(packId,snapshot);}const result=await fn(snapshot);if(result?.status==='removed'){s.packs.delete(packId);s.asked.delete(packId);await refetchCard();await refetchRows();render();}else if(result?.snapshot){s.packs.set(packId,result.snapshot);s.asked.set(packId,result.snapshot.revision);render();void refetchRows().catch(()=>{});}return result;};
        try{return await attempt();}catch(e){if(!conflict(e))throw e;s.packs.set(packId,await binding.service.getPackSnapshot({packId}));return attempt();}
      },quiet);
    },
    reload:async()=>{await refetchCard();if(binding.service)await refetchRows();}};
}

async function readStageCard(binding,path) {
  try{return await binding.rpc('getCardAssetBindings',{path,metadataOnly:true});}
  catch(error){if(error?.code==='NOT_FOUND')return null;throw error;}
}
function StagePage({binding,ready,sessionId,path,cardName,nav,prompts,onEngine,takeEngineFocus,onJudge,onCommands}) {
  // One round of small reads draws the page: the card's binding state (metadataOnly: the page reads its cardId, extension
  // and revision, never the bound figures' documents), the pack list summaries and the settings layers. The full
  // documents of the packs it reads entries of come after the first draw (writer.ensureDetails below); the sections that
  // need them wait on their own (人物's placeholders).
  const state=useLoad(binding,async()=>{
    // Only the card lookup can report a missing card. Independent settings keep their normal result/error paths.
    const card=readStageCard(binding,path);
    if(!ready)return {card:await card,packs:[],engine:null,reading:null,autoCast:null};
    const [loaded,packs,engine,reading,autoCast]=await Promise.all([card,loadPackRows(binding),binding.rpc('getAssetEngineSettings').catch(()=>null),binding.tts?binding.tts.call('reading').catch(()=>null):null,binding.rpc('getAutoCastSettings').catch(()=>null),binding.loadSettings?.()]);
    return {card:loaded,packs,engine,reading,autoCast};
  },[path,ready]);
  const writer=useStageWriter(binding,path,state,sessionId);
  // A pack lit after the load (or a changed revision) is read in full; the page renders again when it arrives.
  React.useEffect(()=>{void writer.ensureDetails().catch(()=>{});});
  const [confirm,setConfirm]=React.useState(null),[layer,setLayer]=React.useState(null),[packModal,setPackModal]=React.useState(null),[modPage,setModPage]=React.useState(null),[voicePage,setVoicePage]=React.useState(false),[autoCastPage,setAutoCastPage]=React.useState(false),[dialoguePage,setDialoguePage]=React.useState(false);
  // 设置向导 is a sub-page of this page (‹ / Esc back).
  const [wizard,setWizard]=React.useState(false),wizardReturn=React.useRef(null),[setupComplete,setSetupComplete]=React.useState(0),pageRef=React.useRef(null);
  // 人物's ＋ opens the 新人物 page as a sub-page (‹ / Esc back to the ＋).
  const [newFigure,setNewFigure]=React.useState(false),newFigureReturn=React.useRef(null);
  React.useEffect(()=>{if(!wizard && setupComplete){const section=pageRef.current?.querySelector(':scope > .ap-stage-basic');section?.scrollIntoView?.({block:'start'});section?.querySelector('.ap-section-toggle')?.focus?.({preventScroll:true});}},[wizard,setupComplete]);
  // the mod whose page was just left, so its row's 「›」 takes the focus back.
  const modReturn=React.useRef(null),voiceReturn=React.useRef(false),autoCastReturn=React.useRef(false),dialogueReturn=React.useRef(false);
  // the 演出规则 editor and its in-place engine writes are gone.
  const ext=writer.extension;
  useStageSetupAutoOpen({binding,path,ready,stageOn:!!state.value&&!!ext?.assetBindings&&stageActive(stagePrefs(ext,writer.engine)).stage,open:()=>setWizard(true)});
  if(!state.value)return h('div',{className:'ap-card'},state.error?h(ErrorBox,{error:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.99c43f43", { p0: state.error }) : ('读取舞台设置失败（'+state.error+'）')),reload:state.reload}):h(Loading,{shape:'fields'}));
  const cardMissing=writer.card===null;
  if(!cardMissing&&!ext?.assetBindings)return h(StageFirstRun,{writer,cardName});
  const engine=writer.engine,prefs=stagePrefs(ext,engine),active=stageActive(prefs),packs=writer.packs;
  // whether a figure can speak is each figure's own state (useStageVoiceProblems), not the length of the service list:
  // browser speech needs no service.
  const ttsState=binding.tts?'ok':'off';
  const enable=key=>writer.write(current=>stageSwitchPatch(current,stageEnable(key,active,prefs)));
  const status=writer.status;
  const saveState=h('span',{className:'ap-save-state',role:'status','data-state':typeof status==='object'?'error':status},status==='saving'?(globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…"):status==='saved'?(globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"):'');
  const wizardButton=stageSetupReady(binding)&&h('button',{type:'button',className:'ap-manage ap-wizard-open',ref:wizardReturn,onClick:()=>setWizard(true)},(globalThis.__dshTavernT?.("assetPackSetupUi.b2a70890") ?? "设置向导"));
  const ctx={binding,path,sessionId,cardName,setupComplete,cardId:state.value.card.cardId,onEngine,takeEngineFocus,onJudge,onCommands,headTools:h('span',{className:'ap-stage-head-tools'},saveState,wizardButton),writer,ext,prefs,active,packs,engine,ttsState,nav,enable,setConfirm,openLayer:render=>setLayer(()=>render),
    // tab (optional): 'gen' opens the figure on 生图, 'voice' on its 声音 page (设置向导 › 配角色).
    openPack:(packId,kind,figureId,tab)=>setPackModal({packId,kind,figureId,tab,at:Date.now()}),
    openNewFigure:stageSetupReady(binding)?()=>{newFigureReturn.current=typeof document==='undefined'?null:document.activeElement;setNewFigure(true);}:undefined,
    // a mod's settings open in place as a sub-page of 舞台设置 (模组 rows and
    // 提示词 › 模组 labels); the separate 模组库 tab is gone.
    // 物品 is a built-in capability with no page (its entries are in 舞台素材): its prompt label is not a link.
    openMod:(cardMissing||writer.card?.cardId)&&binding.engineRpc?modId=>setModPage(modId):undefined,
    onVoice:()=>setVoicePage(true),takeVoiceFocus:()=>{const value=voiceReturn.current;voiceReturn.current=false;return value;},
    onDialogue:prompts?.dialogueEditor?()=>setDialoguePage(true):undefined,takeDialogueFocus:()=>{const value=dialogueReturn.current;dialogueReturn.current=false;return value;},
    onAutoCast:()=>setAutoCastPage(true),takeAutoCastFocus:()=>{const value=autoCastReturn.current;autoCastReturn.current=false;return value;},
    takeModFocus:modId=>{if(modReturn.current!==modId)return false;modReturn.current=null;return true;}};
  // Dialogs render outside the page's size container so they position against the viewport.
  const closeNewFigure=()=>{setNewFigure(false);setTimeout(()=>{const back=newFigureReturn.current;if(back?.isConnected)back.focus?.({preventScroll:true});},0);};
  return h(React.Fragment,null,!cardMissing&&newFigure&&!wizard?h('div',{className:'ap-card ap-stage-page'},
    h(NewFigurePage,{ctx,parent:(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"),ensurePack:()=>stageSetupCardPack(ctx),onBack:closeNewFigure,onCreated:closeNewFigure})):
    !cardMissing&&wizard?h('div',{className:'ap-card ap-stage-page'},
    h(StageSetupWizard,{ctx,onComplete:()=>{setWizard(false);setSetupComplete(value=>value+1);},onClose:()=>{setWizard(false);setTimeout(()=>wizardReturn.current?.focus?.(),0);}})):
    voicePage?h('div',{className:'ap-card ap-stage-page'},
    h(StageVoicePage,{ctx,onBack:()=>{voiceReturn.current=true;setVoicePage(false);}})):
    dialoguePage?h('div',{className:'ap-card ap-stage-page'},
    h(StageDialoguePage,{ctx,editor:prompts.dialogueEditor,onBack:()=>{dialogueReturn.current=true;setDialoguePage(false);}})):
    autoCastPage?h('div',{className:'ap-card ap-stage-page'},
    h(StageAutoCastPage,{ctx,onBack:()=>{autoCastReturn.current=true;setAutoCastPage(false);}})):
    modPage?h('div',{className:'ap-card ap-stage-page'},
    h(StageModPage,{ctx,cardId:ctx.cardId,modId:modPage,onBack:()=>{modReturn.current=modPage;setModPage(null);}})):
    h('div',{className:'ap-card ap-stage-page',ref:pageRef},
    typeof status==='object'&&h(ErrorBox,{error:status.error,reload:()=>writer.reload()}),
    cardMissing&&h(HintLine,{text:'这局的人物卡已删除'}),
    !ready&&h('p',{className:'ap-alert',role:'status'},(globalThis.__dshTavernT?.("assetPackUi.15c73d81") ?? "素材插件不可用")),
    // 基础设置 (the card's switches) → 模组 → 素材包 (pack section merge: with 导入导出) →
    // 人物 → 开场设置 → 提示词 (the 读音词典 is global, in the 配音 page: ReadingsEditor). (prompt view complete) 导演指令 is a row of 提示词 › 2 导演, no section of its
    // own. no 变量对照 section — each mod reads card variables through its own
    // settings (自动 / 引用).
    // no 全局设置 section. the
    // 「舞台模式 ›」 row opens the 舞台模式 page (the former 舞台引擎 page); there is no separate engine row.
    // 模组 sits directly below 基础设置, above 素材包.
    h(StageSwitches,{ctx}),
    h(StageModSection,{ctx,cardId:ctx.cardId}),
    !cardMissing&&h(React.Fragment,null,
      h(StagePackSection,{ctx,ready,state}),
      ready&&h(StageCastEntry,{ctx}),
      h(StageOpenings,{ctx}),
      h(StagePrompts,{ctx,prompts}))),
    // packs-v3: the pack modal and other layers sit under the shared confirmation, so it always shows on top.
    packModal&&ready&&h(StagePackModal,{key:packModal.packId+':'+packModal.at,ctx,packId:packModal.packId,kind:packModal.kind,figureId:packModal.figureId,tab:packModal.tab,onClose:()=>setPackModal(null)}),
    // The layer gets the live ctx as well, so a layer that stays open across saves renders the newest state.
    layer&&layer(()=>setLayer(null),ctx),
    confirm&&h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(null)}));
}

// 默认舞台皮肤 is the CONFIG skin select in the panel's paint — the trigger shows the
// chosen skin's mini stage and name, the menu every skin with its own mini stage and a ✓; a search box once the list is
// long. The thumbnails are the CONFIG's (.fork-gal-config-theme-art): a built-in paints its theme scope, a pack skin the
// palette of its own document (default level), else its initial. Saves the engine's dialogueTheme at once.
const STAGE_BUILTIN_SKINS=[['classic',(globalThis.__dshTavernT?.("stageAssetPackCardUi.c0ca4b88") ?? "经典")],['crt',(globalThis.__dshTavernT?.("stageAssetPackCardUi.b8e443f8") ?? "显像管")],['aero',(globalThis.__dshTavernT?.("stageAssetPackCardUi.aa12b97f") ?? "千禧晴空")]];
const SKIN_SEARCH_MIN=8;
// pack skin refs compare by identity; this module owns its key (the widget page's refKey is function-local).
const stageSkinKey=value=>typeof value==='string'?value:JSON.stringify([value?.packId,value?.kind,value?.assetId]);
function stageSkinPalette(document) {
  const level=document?.levels?.[document.levels.default];
  if(level?.look==='theme')return null;
  const look=level?{...document,...Object.fromEntries(['textbox','textStyle','ui'].filter(key=>Object.hasOwn(level,key)).map(key=>[key,level[key]]))}:document;
  const paint={...look?.textbox?.paint,...look?.ui};
  if(!paint.bg)return null;
  const fg=paint.fg||paint.bg,radius=look.ui?.radius??look.textbox?.shape?.radius;
  return {bg:paint.bg,fg,accent:paint.accent||look.textStyle?.emphasis||fg,border:paint.border||paint.fgMuted||fg,radius:typeof radius==='number'?radius:10};
}
// packs: the full documents of the packs whose skins are offered (the global default offers the globally enabled packs').
// A skin switched off (关闭, enabled: false; protocol assetEntryEnabled) is not offered.
function stageSkinChoices(packs) {
  const choices=STAGE_BUILTIN_SKINS.map(([value,label])=>({value,label}));
  for(const pack of packs) {
    for(const asset of pack.manifest.assets.filter(a=>a.kind==='skins'&&a.enabled!==false)) {
      const document=pack.skins?.[asset.id];if(!document)continue;
      choices.push({value:{packId:pack.manifest.id,kind:'skins',assetId:asset.id},label:document.label,note:document.directorNote,palette:stageSkinPalette(document)});
    }
  }
  return choices;
}
function StageSkinArt({choice}) {
  const marks=[h('i',{key:'n',className:'art-name'}),h('i',{key:'l',className:'art-line'}),h('i',{key:'s',className:'art-line is-short'}),h('i',{key:'g',className:'art-gem'})];
  if(typeof choice.value==='string')return h('span',{className:'fork-gal-config-theme-art fork-gal-theme-scope','data-theme':choice.value,'aria-hidden':true},marks);
  const p=choice.palette;
  if(!p)return h('span',{className:'fork-gal-config-theme-art is-unknown','aria-hidden':true},h('b',null,Array.from(choice.label||'')[0]||'?'));
  return h('span',{className:'fork-gal-config-theme-art','aria-hidden':true,style:{'--gal-ui-surface-2':p.bg,'--gal-ui-surface':p.bg,'--gal-ui-ink':p.fg,'--gal-ui-accent':p.accent,'--gal-ui-line':p.border,
    '--gal-ui-gem':'polygon(0 0, 100% 0, 50% 100%)','--gal-ui-gem-width':'9px','--gal-ui-gem-height':'7px','--gal-ui-gem-fill':p.accent,'--gal-ui-radius':p.radius+'px'}},marks);
}
function StageSkinPicker({label,choices,value,onChange}) {
  const [query,setQuery]=React.useState(''),trigger=React.useRef(null),back=()=>setTimeout(()=>trigger.current?.focus?.(),0);
  const current=choices.find(choice=>stageSkinKey(choice.value)===stageSkinKey(value))||null,q=query.trim().toLowerCase();
  const shown=q?choices.filter(choice=>String(choice.label).toLowerCase().includes(q)):choices;
  return h(Popover,{label,fit:true,limit:440,className:'ap-skin-anchor',
    trigger:({toggle,open})=>h('button',{ref:trigger,type:'button',className:'ap-skin-trigger','aria-haspopup':'menu','aria-expanded':open,'aria-label':label+'：'+(current?.label||(globalThis.__dshTavernT?.("common.53e2db70") ?? "未选择")),
      onClick:()=>{setQuery('');toggle();}},current&&h(StageSkinArt,{choice:current}),h('span',{className:'ap-skin-name'},current?.label||(globalThis.__dshTavernT?.("common.53e2db70") ?? "未选择")),h(Glyph,{name:'chevDown'})),
    content:close=>h('div',{className:'ap-skin-menu',ref:openingMenuFocus,onKeyDown:e=>openingMenuKeys(e,back)},
      choices.length>SKIN_SEARCH_MIN&&h(PackSearchBox,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.9f7f16e7") ?? "搜索皮肤"),value:query,onChange:setQuery,className:'is-compact'}),
      shown.map(choice=>{const on=choice===current;
        return h('button',{key:stageSkinKey(choice.value),type:'button',role:'menuitemradio','aria-checked':on,className:'ap-menu-item ap-skin-option',title:choice.note||undefined,
          onClick:()=>{close();if(!on)onChange(choice.value);back();}},h(StageSkinArt,{choice}),h('span',{className:'ap-skin-name'},choice.label),on&&h('span',{className:'ap-state-check'},h(Glyph,{name:'check'})));}),
      !shown.length&&h(EmptyState,{compact:true,noun:(globalThis.__dshTavernT?.("assetPackUi.cd5778ae") ?? "皮肤"),query,onClear:()=>setQuery('')}))});
}

// 5.2: the only solid button on the page.
function StageFirstRun({writer,cardName}) {
  // The optimistic write swaps this page for the full one while it saves; a refused save brings this page back as a new
  // instance, so the reason is the writer's own (status.error), not local state.
  const [busy,setBusy]=React.useState(false),error=typeof writer.status==='object'?writer.status.error:'';
  async function start(){setBusy(true);try{await writer.write(current=>({assetBindings:current.assetBindings,stage:{enabled:true}}));}catch(_){}finally{setBusy(false);}}
  return h('div',{className:'ap-first-run'},
    h('p',{className:'ap-first-title'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.7fccd333") ?? "这张卡还没有舞台设置")),
    h('div',{className:'ap-inline-actions is-start'},h(Button,{primary:true,disabled:busy,onClick:start},h(Glyph,{name:'bubble'}),busy?(globalThis.__dshTavernT?.("replyObserver.82ada826") ?? "正在开启…"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.0cad9ca2") ?? "启用舞台（对话气泡）")),
      // this is the stage's prerequisite, so the button names the stage, not only the bubbles.
      h(Help,{text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f207b98a") ?? "开启后聊天顶栏出现「舞台」入口，正文按带头像的对话气泡显示；之后可以给角色配形象和声音。")})),
    error&&h('p',{className:'ap-alert',role:'alert'},error));
}

// The row's 「›」 does the opening (one library pack opens it, several list them).
const pressRowJump=row=>row.querySelector('.ap-kind-jump')?.click();
// The voices that cannot speak, one entry each: {ref, name, reason} — the figures in cast order (stageFigureRows, the order
// 「人物」 shows), then the figures 通用声音 and 旁白 point at (useStagePointed; under those names, once each, a figure of the
// cast not twice; one gone: ref 'library', choose another there). Each state is the host's one answer (getFigureVoiceEditor:
// the exact service/model/voice used now; browser speech and a configured service have none), never a guess from the
// service list. The voice plugin switched off is the one problem of the whole card ({ref:null}). A synthesis result, a
// pack/engine or a pointer change re-reads in place — the previous answer stays until the new one arrives, so the ⚠ never
// blinks between reads.
const STAGE_VOICE_REASONS={VOICE_UNSET:(globalThis.__dshTavernT?.("assetPackVoiceUi.fd51db78") ?? "还没选声音"),MISSING_REFERENCE:(globalThis.__dshTavernT?.("assetPackVoiceUi.709ab9eb") ?? "还没有参考音频"),SERVICE_REQUIRED:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b4c1d6cb") ?? "音色用的服务还没配置"),QWEN_MODEL_NOT_FOUND:(globalThis.__dshTavernT?.("stageAssetPackCardUi.9c4cb891") ?? "模型无法访问"),QWEN_VOICE_UNSUPPORTED:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a8e38b5c") ?? "模型不支持这个音色")};
const STAGE_VOICE_LINES=5;
const sameRef=(a,b)=>!!a&&!!b&&a.packId===b.packId&&a.figureId===b.figureId;
function useStageVoiceProblems(ctx) {
  const rows=stageFigureRows(ctx).filter(row=>row.figure?.enabled&&row.figure.voice&&row.figure.voice.source!==null);
  const narrator=narratorLayers(ctx.ext,ctx.writer.reading).effective,pointed=useStagePointed(ctx);
  // 通用声音 then 旁白 (while it speaks): one entry per figure they point at; 旁白 on the same figure joins 通用声音's name.
  const voices=[];
  for(const row of (pointed.rows||[]).filter(row=>row.ref&&(row.id==='general'||narrator.enabled))){
    const same=voices.find(v=>sameRef(v.ref,row.ref));
    if(same)same.name+='、'+row.label;else if(!rows.some(r=>sameRef(r.ref,row.ref)))voices.push({ref:row.ref,name:row.label,missing:!row.figure,voiced:!!row.figure?.voice&&row.figure.voice.source!==null});
  }
  const key=JSON.stringify([rows.map(row=>[row.ref,row.pack.revision]),voices,pointed.revisions]);
  const issue=async ref=>((await ctx.binding.rpc('getFigureVoiceEditor',ref)).issues||[]).find(issue=>STAGE_VOICE_REASONS[issue.code]);
  const state=useVoiceLoad(async()=>!pointed.rows?null:Promise.all([...rows.map(row=>({ref:row.ref,name:row.figure.name})),...voices].map(async v=>{
    if(v.missing)return {ref:'library',name:v.name,reason:(globalThis.__dshTavernT?.("stageAssetPackCardUi.c342ec38") ?? "找不到所选人物，重新选")};
    if(v.voiced===false)return null;
    try { const found=await issue(v.ref);return found?{ref:v.ref,name:v.name,reason:STAGE_VOICE_REASONS[found.code]}:null; }
    catch { return null; }
  })),[ctx.binding]);
  useVoiceRefresh(ctx.binding,state.reload,[key,ctx.engine?.revision]);
  if(ctx.ttsState==='off')return [{ref:null,name:null,reason:(globalThis.__dshTavernT?.("assetPackVoiceUi.69ae3e28") ?? "配音插件未启用")}];
  return state.value?.filter(Boolean)||[];
}
const stageVoiceLine=problem=>problem.name?problem.name+'：'+problem.reason:problem.reason;
// A figure's problem (通用声音 / 旁白's too) opens that figure in the 素材库 on its 声音 page; a pointed figure gone opens the
// 素材库's 人物 (its ⋯ › 用作… chooses another); the card-wide one opens 语音后端.
function stageVoiceFix(ctx,problem) {
  if(problem.ref==='library')return ctx.nav?.openLibrary?()=>ctx.nav.openLibrary({kind:'figures'}):undefined;
  if(problem.ref)return ()=>ctx.openPack(problem.ref.packId,'figures',problem.ref.figureId,'voice');
  return ctx.nav?.openTab?()=>ctx.nav.openTab('dsh-tts:voice'):undefined;
}
// 「配音 › …… ⚠ 去设置  全局开启 ⌄」: the ⚠ sits where every 基础设置 / 模组 row puts it, just before the switch
// (ui-design.md R18). Its tooltip lists one line per figure (at most five, then 「还有 N 个」); 「去设置」 opens the first.
function StageVoiceRow({ctx}) {
  const jump=React.useRef(null),problems=useStageVoiceProblems(ctx);
  React.useEffect(()=>{if(ctx.takeVoiceFocus?.())jump.current?.focus?.();},[]);
  const blocked=!ctx.active.dialogue,fix=problems[0]&&stageVoiceFix(ctx,problems[0]);
  const lines=problems.slice(0,STAGE_VOICE_LINES).map(stageVoiceLine).concat(problems.length>STAGE_VOICE_LINES?[(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.ccdfdd68", { p0: problems.length-STAGE_VOICE_LINES }) : ('还有 '+(problems.length-STAGE_VOICE_LINES)+' 个'))]:[]);
  return h(SwitchRow,{label:(globalThis.__dshTavernT?.("common.0f10bb37") ?? "配音"),icon:'voice',disabled:blocked,help:blocked?VOICE_HELP.needBubble:undefined,onOpen:pressRowJump,
    tag:stageSwitchTag(ctx,'voice',(globalThis.__dshTavernT?.("common.0f10bb37") ?? "配音"),blocked),status:h(React.Fragment,null,
      h('button',{type:'button',ref:jump,className:'ap-kind-jump','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.6d8aa723") ?? "配音设置"),title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.6d8aa723") ?? "配音设置"),disabled:blocked,onClick:()=>ctx.onVoice()},h(Glyph,{name:'chevRight'})),
      lines.length?h(HintLine,{compact:true,text:lines.join('\n'),action:fix&&(globalThis.__dshTavernT?.("assetPackVoiceUi.1f2998c9") ?? "去设置"),onAction:fix}):null)});
}
// The 配音 page lists the same problems, each line with its own 「去设置」.
function StageVoiceProblems({ctx}) {
  const problems=useStageVoiceProblems(ctx);
  if(!problems.length)return null;
  const rest=problems.length-STAGE_VOICE_LINES;
  return h('div',{className:'ap-voice-problems'},problems.slice(0,STAGE_VOICE_LINES).map((problem,i)=>{const fix=stageVoiceFix(ctx,problem);
    return h(HintLine,{key:problem.ref?.packId?problem.ref.packId+'/'+problem.ref.figureId:problem.name||i,text:stageVoiceLine(problem),action:fix&&(globalThis.__dshTavernT?.("assetPackVoiceUi.1f2998c9") ?? "去设置"),onAction:fix});}),
    rest>0&&h('p',{className:'ap-voice-problems-more'},(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.ccdfdd68", { p0: rest }) : ('还有 '+rest+' 个'))));
}
const stageNeedText=(key,active)=>(globalThis.__dshTavernT?.("backgroundWait.d6e5de19") ?? "需要")+stageMissing(key,active).filter(k=>k!==key).map(k=>STAGE_NAMES[k]).join((globalThis.__dshTavernT?.("stageAssetPackCardUi.9a3eb340") ?? "和"));

// 「基础设置」 — the card's switches in one list, the sounds (used far more often than
// 导演指令) right under 舞台模式. A sound on: this card plays that kind and the director may use it (stage.<key>
// follows the default); off: neither (stage.<key> = false; cardEngineSettings / the audio projection). The engine
// dimension of 环境音 is `soundscape`; a kind switched off for every card is the only warning.
const STAGE_BASIC_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.02e656b0") ?? "每个开关和模组一样有四种状态：全局开启 / 关闭对没有单独设置的卡生效，并清除这张卡的设置；本卡开启 / 关闭只在这张卡生效，本卡关闭优先。“对话气泡”和“舞台模式”共用这张卡的一项设置，舞台模式需要对话气泡；带舞台的人物卡导入时已是本卡开启。某张卡没有对应素材时，导演不会收到相关说明。");
const AUDIO_ROWS=[['music','BGM','music','music'],['sfx',(globalThis.__dshTavernT?.("common.505e64c2") ?? "音效"),'sfx','sfx'],['ambience',(globalThis.__dshTavernT?.("common.78d3511a") ?? "环境音"),'ambience','soundscape']];
// One 基础设置 switch as the mods' text switch (ModSwitchTag, the one implementation). 本卡 writes this card's layer; a 全局
// choice clears it (when set), then writes the global layer (when it differs) - like a mod's two plans. `global` is the
// global layer's boolean, `card` the card's 'on' / 'off' (undefined: not set).
// `confirmOff` (optional): asked with the change before it is written, when the change turns the switch off.
function StageSwitchTag({name,global,card,disabled,busy,writeCard,writeGlobal,confirmOff}) {
  const change=(scope,value)=>{
    const apply=()=>{
      if(scope==='card')return writeCard(value);
      return Promise.all([card!==undefined&&writeCard(undefined),global!==value&&writeGlobal(value)]);
    };
    const after=scope==='card'?modSwitchOn(global,value):value===true;
    if(confirmOff&&modSwitchOn(global,card)&&!after)return confirmOff(apply);
    return apply();
  };
  return h(ModSwitchTag,{name,switches:{global,card:card??null,effective:modSwitchOn(global,card)},cardScoped:!!writeCard,busy,disabled,onChange:change});
}
// A stageToggles switch (对话气泡 / 配音 / 舞台模式): global = engine stageToggles.<key>, card = the declaration (对话气泡 /
// 舞台模式) or stage.switches.<key>.
// Turning 对话气泡 off while 舞台模式 is on asks first: most stage cards show who speaks, their faces and voices through bubbles.
const BUBBLE_OFF_CONFIRM={title:'关闭对话气泡',confirmLabel:'仍然关闭',
  body:'绝大多数舞台卡靠对话气泡分人显示台词、头像和配音，关掉后这些卡在舞台上可能只剩旁白。只有这张卡的玩法本身不用对话气泡时才建议关闭。确定关闭吗？'};
function stageSwitchTag(ctx,key,name,disabled) {
  const {global,card}=stageSwitchLayers(ctx.ext,ctx.engine);
  const confirmOff=key==='dialogue'&&ctx.active.stage&&ctx.setConfirm?apply=>ctx.setConfirm({...BUBBLE_OFF_CONFIRM,onConfirm:apply}):undefined;
  return h(StageSwitchTag,{name,global:global[key]===true,card:card[key],disabled:disabled||!ctx.engine,confirmOff,
    writeCard:!ctx.cardMissing?value=>ctx.writer.write(ext=>stageSwitchPatch(ext,{[key]:value})):undefined,writeGlobal:value=>ctx.writer.global({[key]:value})});
}
function StageSwitches({ctx}) {
  const {active}=ctx;
  const row=(key,status,onOpen)=>{const blocked=stageMissing(key,active).some(k=>k!==key);
    return h(SwitchRow,{key,label:STAGE_NAMES[key],icon:STAGE_ICONS[key],disabled:blocked,help:blocked?(key==='stage'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.5d71a3a8") ?? "先打开对话气泡"):stageNeedText(key,active)):undefined,
      tag:stageSwitchTag(ctx,key,STAGE_NAMES[key],blocked),status,onOpen});};
  // Sounds play on the stage: greyed (stored choice kept) while 舞台模式 is not in effect, like a dependent switch.
  const sound=([key,label,icon])=>{const missing=stageMissing('stage',active);
    return h(SwitchRow,{key,label,icon,disabled:missing.length>0,help:missing.length?(globalThis.__dshTavernT?.("backgroundWait.d6e5de19") ?? "需要")+missing.map(k=>STAGE_NAMES[k]).join((globalThis.__dshTavernT?.("stageAssetPackCardUi.9a3eb340") ?? "和")):undefined,
      tag:stageSwitchTag(ctx,key,label,missing.length>0),status:h(StageKindJump,{ctx,kind:key,label}),onOpen:ctx.nav?.openLibrary&&stageKindPacks(ctx,key).length?pressRowJump:undefined});};
  // a direct child of the page like every other section (no wrapper), so the page's first-section rule picks it, not 模组.
  return h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.35ff7705") ?? "基础设置"),help:STAGE_BASIC_HELP,className:'ap-stage-basic',action:ctx.headTools,reveal:ctx.setupComplete},
    row('dialogue',h(StageDialogueJump,{ctx}),ctx.onDialogue?()=>ctx.onDialogue():undefined),
    h(StageVoiceRow,{key:'voice',ctx}),
    row('stage',h(StageModeJump,{ctx}),ctx.onEngine?()=>ctx.onEngine():undefined),
    h(StageAutoCastRow,{key:'auto-cast',ctx}));
}
// 「对话气泡 ›」 like 「舞台模式 ›」: the switch on the right, the name and the quiet 「›」 open 舞台设置 › 对话气泡. Bubbles do not
// depend on the stage, so the page opens whether or not 舞台模式 is on. Coming back focuses the 「›」.
function StageDialogueJump({ctx}) {
  const jump=React.useRef(null);
  React.useEffect(()=>{if(ctx.takeDialogueFocus?.())jump.current?.focus?.();},[]);
  return ctx.onDialogue?h('button',{type:'button',ref:jump,className:'ap-kind-jump','aria-label':'对话气泡设置',title:'对话气泡设置',onClick:()=>ctx.onDialogue()},h(Glyph,{name:'chevRight'})):null;
}
const DIALOGUE_PAGE_HELP='对话气泡自己的设置：正文提示词里「格式要求」的插入位置、各分块、补充要求和完全自定义模板。开关在基础设置里；这里的修改对所有卡生效，点「保存」后生效。';
// 舞台设置 › 对话气泡: the page head here, the body (the former 「对白提示词」 modal) from the host's dialogueEditor(onBack).
function StageDialoguePage({ctx,editor,onBack}) {
  const root=React.useRef(null);
  React.useEffect(()=>{root.current?.querySelector('button')?.focus();},[]);
  return h('article',{ref:root,className:'ap-mod-detail ap-dialogue-page',onKeyDown:subpageKeys(onBack)},
    h(SubpageHead,{parent:'舞台设置',title:'对话气泡',help:h(Help,{text:DIALOGUE_PAGE_HELP,label:'对话气泡 说明'}),onBack}),
    editor(onBack));
}
// 旁白配音 — a row of 舞台设置 › 配音 (StageVoicePage). Its switch has two layers like a mod's settings (ui-design.md R8 /
// §三.25): the global layer (the tts plugin's tts.reading.narrator) and this card's (stage.narrator.enabled). The host reads the
// same layers (card-stage-settings.js effectiveNarrator).

const NARRATOR_DEFAULT=Object.freeze({enabled:false});
// its switch is four-state too: the card layer's enabled (true 本卡开启, false 本卡关闭) with the global one.
const narratorCardSwitch=card=>card.enabled===undefined?undefined:card.enabled?'on':'off';
function narratorLayers(ext,reading) {
  const global={...NARRATOR_DEFAULT,...reading?.narrator},card=ext?.stage?.narrator||{};
  return {global,card,effective:{enabled:modSwitchOn(global.enabled===true,narratorCardSwitch(card))}};
}
// A card layer patch: `undefined` removes a key; an empty layer removes stage.narrator.
function narratorCardPatch(ext,changes) {
  const next={...(ext?.stage?.narrator||{}),...changes};
  for(const key of Object.keys(next))if(next[key]===undefined)delete next[key];
  return stagePatch(ext,{narrator:Object.keys(next).length?next:undefined});
}
function narratorWrite(ctx,scope,changes) {
  if(scope==='card')return ctx.writer.write(ext=>narratorCardPatch(ext,changes));
  const reset=Object.fromEntries(Object.entries(changes).map(([key,value])=>[key,value===undefined?NARRATOR_DEFAULT[key]:value]));
  return ctx.writer.setReading({narrator:reset});
}
// 通用声音 / 旁白 speak with the figure tts.reading() points at (any installed pack, lit or not; set in the 素材库, that
// figure's voice page ⋯ › 用作…). rows: [{id, label, ref|null, pack, figure|null}] once read (null before); a figure
// gone has ref but no figure. A pack of the card is the session's copy; another is read once per pointer.
const STAGE_POINTERS=[['general',(globalThis.__dshTavernT?.("stageAssetPackCardUi.94cbdd48") ?? "默认声音")],['narrator',(globalThis.__dshTavernT?.("stageAssetPackCardUi.db8506c7") ?? "默认旁白")]];
function useStagePointed(ctx) {
  const pointers=useReadingPointers(ctx.binding),reading=pointers.value,refs=STAGE_POINTERS.map(([id])=>reading?.[id]?.figure||null);
  const state=useVoiceLoad(async()=>!reading?null:Promise.all(refs.map(async ref=>{
    if(!ref)return {ref:null,pack:null,figure:null};
    const pack=ctx.writer.pack(ref.packId)||await ctx.binding.service.getPackSnapshot({packId:ref.packId}).catch(()=>null);
    return {ref,pack,figure:pack?.figures[ref.figureId]||null};
  })),[ctx.binding,JSON.stringify(refs),!!reading],{keep:true});
  const rows=state.value&&STAGE_POINTERS.map(([id,label],i)=>({id,label,...state.value[i]}));
  return {rows,revisions:rows?.map(row=>row.pack?.revision??null),reload:state.reload};
}
const VOICE_HELP={
  page:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f9f4e5a8") ?? "默认人物和默认旁白都在素材库里，可以像其他人物一样设置音色。旁白配音也可以按卡开关。"),
  general:(globalThis.__dshTavernT?.("stageAssetPackCardUi.904a5e9b") ?? "默认人物的声音用于没有专属音色的角色和临时 NPC。点声音名换音色，点右侧箭头打开对应人物。"),
  narr:(globalThis.__dshTavernT?.("stageAssetPackCardUi.ee52eb0b") ?? "默认旁白的声音用于读出气泡外的叙述。点声音名换音色，点右侧箭头打开对应人物。"),
  cast:(globalThis.__dshTavernT?.("stageAssetPackCardUi.60a8db8e") ?? "本卡用到的人物；点一行在素材库里改它的声音。"),
  needBubble:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e1c3a421") ?? "角色配音和旁白配音在对话气泡里播放，要先打开对话气泡。")};
// 通用声音 / 旁白's one row: ▶ · its voice's name ⌄ — the same 选择声音 list (no 「通用声音」 row), which
// writes the voice of the figure it points at — · where that voice comes from · › (that figure's 声音 tab). Pointing at none:
// the browser's default voice; at a figure gone: silent. Both open the 素材库's 人物.
function StagePointedVoice({ctx,row,onChanged}) {
  if(!row)return null;
  const library=()=>ctx.nav?.openLibrary?.({kind:'figures'});
  if(!row.figure)return h('div',{className:'ap-vx-stage-row'},h('span',{className:'ap-vx-row-pad','aria-hidden':true}),
    h('span',{className:'ap-vx-stage-name is-quiet'},row.ref?(globalThis.__dshTavernT?.("stageAssetPackCardUi.31175604") ?? "找不到所选人物"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.5c67fcf0") ?? "浏览器默认声音")),
    h(IconButton,{icon:'chevRight',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.2906c3c8", { p0: row.label }) : (row.label+'：去素材库选人物')),className:'ap-vx-go',onClick:library}));
  return h(StagePointedChoice,{ctx,row,onChanged});
}
function StagePointedChoice({ctx,row,onChanged}) {
  const {binding}=ctx,{pack,figure,ref}=row,spec=figureVoiceSpec(pack,figure),muted=figure.voice?.source===null;
  const [error,setError]=React.useState(''),[adding,setAdding]=React.useState(false),preview=useVoicePreview(binding,null),readiness=useVoiceReadiness(binding);
  const commitVoice=async job=>{const result=await job(await binding.service.getPackSnapshot({packId:ref.packId}));onChanged?.();return result;};
  const writer=useVoiceWriter({binding,pack,figure,commitVoice,setError,askShared:async()=>'all'});
  const source=spec&&!muted?spec.sources[voiceSourceId(spec,figure.voice)]:null,language=figureVoiceLanguage(spec,figure.voice);
  const key='stage:'+row.id,name=spec?spec.name:(globalThis.__dshTavernT?.("stageAssetPackCardUi.7fb3107f") ?? "没有声音");
  const candidate=voiceSpec=>({packId:ref.packId,figureId:ref.figureId,expectedRevision:pack.revision,voiceSpec});
  const play=()=>source.provider==='browser'?preview.playBrowser(key,{voice:source.voiceName,language,text:sampleText(language)}):
    preview.play(key,{packId:ref.packId,figureId:ref.figureId,expectedRevision:pack.revision},{label:row.label});
  const meta=muted?(globalThis.__dshTavernT?.("assetPackVoiceUi.792127e0") ?? "不配音"):source?[voiceServiceName(readiness.services,source),voiceLanguageName(primaryLanguage(language))].join(' · '):'';
  const openSettings=ctx.nav?.openTab?(provider,options)=>openVoiceSettings(ctx.nav,provider,options):null;
  return h(React.Fragment,null,h('div',{className:'ap-vx-stage-row'},
      h(VoiceRowPlay,{state:preview.of(key),label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackVoiceUi.4df00f1b", { p0: row.label }) : ('试听「'+row.label+'」')),disabled:!source||!!voiceSourceUnset(source)||!binding.tts,onClick:play}),
      h(VoicePicker,{binding,pack,figure,current:spec?figure.voice.voice:null,preview,candidate,setError,label:row.label,
        trigger:({open,toggle})=>h('button',{type:'button',className:'ap-vx-name','aria-label':row.label+'：'+name,'aria-expanded':open,onClick:toggle},h('span',null,name),h(Glyph,{name:'chevDown'})),
        onPick:choice=>{preview.stop();return writer.pick(choice);},onAdd:()=>setAdding(true)}),
      h('span',{className:'ap-vx-row-meta'},meta),
      h(IconButton,{icon:'chevRight',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.8ff3991c", { p0: figure.name }) : ('打开「'+figure.name+'」的声音')),className:'ap-vx-go',onClick:()=>{preview.stop();ctx.openPack(ref.packId,'figures',ref.figureId,'voice');}})),
    error&&h('p',{className:'ap-alert',role:'alert'},error),
    adding&&h(VoiceAddDialog,{binding,pack,figure,language,readiness,preview,candidate,writer,openSettings,onClose:()=>{preview.stop();setAdding(false);},onDone:()=>setAdding(false)}),
    preview.dialog);
}
function StageVoicePage({ctx,onBack}) {
  const root=React.useRef(null),pointed=useStagePointed(ctx);
  React.useEffect(()=>{root.current?.querySelector('button')?.focus();},[]);
  const narrator=narratorLayers(ctx.ext,ctx.writer.reading),bubble=ctx.active.dialogue;
  const narratorTag=h(StageSwitchTag,{name:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e50d080f") ?? "旁白配音"),global:narrator.global.enabled===true,card:narratorCardSwitch(narrator.card),disabled:!bubble,
    writeCard:!ctx.cardMissing?value=>narratorWrite(ctx,'card',{enabled:value===undefined?undefined:value==='on'}):undefined,writeGlobal:value=>narratorWrite(ctx,'global',{enabled:value})});
  return h('article',{ref:root,className:'ap-mod-detail ap-voice-page',onKeyDown:subpageKeys(onBack)},
    h(SubpageHead,{parent:(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"),title:(globalThis.__dshTavernT?.("common.0f10bb37") ?? "配音"),help:h(Help,{text:VOICE_HELP.page,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.01a52e99") ?? "配音 说明")}),onBack}),
    h(StageVoiceProblems,{ctx}),
    h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.94cbdd48") ?? "默认声音"),foldKey:'voice/general',help:VOICE_HELP.general,action:stageVoiceBackendLink(ctx)},
      h(StagePointedVoice,{ctx,row:pointed.rows?.[0],onChanged:pointed.reload})),
    // The switch controls narration in play. Its voice can be edited at any time.
    h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.db8506c7") ?? "默认旁白"),foldKey:'voice/narrator',help:bubble?VOICE_HELP.narr:VOICE_HELP.needBubble,action:narratorTag},
      h(StagePointedVoice,{ctx,row:pointed.rows?.[1],onChanged:pointed.reload})),
    !ctx.cardMissing&&h(StageCastVoices,{ctx}));
}
// 「语音后端 ›」 at the right of a section head (the TTS plugin's tab), like the 素材库 voice page's.
const stageVoiceBackendLink=ctx=>ctx.nav?.openTab?h(Button,{className:'ap-link ap-voice-backend',onClick:()=>ctx.nav.openTab('dsh-tts:voice')},(globalThis.__dshTavernT?.("assetPackVoiceUi.5b5cb928") ?? "语音后端 ›")):null;
// 角色声音: the card's enabled figures (cast order) with what each speaks with; a row opens that figure on its 声音 page
// in the 素材库, 「素材库 ›」 the 素材库 itself.
function StageCastVoices({ctx}) {
  const rows=stageFigureRows(ctx).filter(row=>row.figure?.enabled).map(row=>({...row,
    face:h(FigureCastFace,{binding:ctx.binding,packId:row.ref.packId,pack:row.pack,figure:row.figure,sprites:row.sprites,avatar:figureAvatar(row.figure,row.sprites),label:'',className:'ap-avatar is-mini',frame:'face'})}));
  const library=ctx.nav?.openLibrary&&h(Button,{className:'ap-link',onClick:()=>ctx.nav.openLibrary({kind:'figures'})},(globalThis.__dshTavernT?.("stageAssetPackCardUi.5d44ea29") ?? "素材库 ›"));
  return h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.3fc3637f") ?? "角色声音"),meta:rows.length||undefined,foldKey:'voice/cast',help:VOICE_HELP.cast,action:library,className:'ap-cast-voices-section'},
    h(CastVoiceList,{binding:ctx.binding,rows,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.3fc3637f") ?? "角色声音"),onOpen:ref=>ctx.openPack(ref.packId,'figures',ref.figureId,'voice')}));
}
function StagePerformanceRow({ctx}) {
  const jump=React.useRef(null),missing=stageMissing('stage',ctx.active);
  React.useEffect(()=>{if(ctx.takePerformanceFocus?.())jump.current?.focus?.();},[]);
  return h(SwitchRow,{label:(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"),icon:'performances',disabled:missing.length>0,
    help:missing.length?(globalThis.__dshTavernT?.("backgroundWait.d6e5de19") ?? "需要")+missing.map(k=>STAGE_NAMES[k]).join((globalThis.__dshTavernT?.("stageAssetPackCardUi.9a3eb340") ?? "和")):undefined,
    tag:stageSwitchTag(ctx,'performance',(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"),missing.length>0),onOpen:ctx.onPerformances?pressRowJump:undefined,
    status:ctx.onPerformances?h('button',{type:'button',ref:jump,className:'ap-kind-jump','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.e220cb31") ?? "演出组合素材"),title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e220cb31") ?? "演出组合素材"),onClick:()=>ctx.onPerformances()},h(Glyph,{name:'chevRight'})):null});
}
function StagePerformancePage({ctx,onBack}) {
  const root=React.useRef(null);
  React.useEffect(()=>{root.current?.querySelector('button')?.focus();},[]);
  return h('article',{ref:root,className:'ap-mod-detail',onKeyDown:subpageKeys(onBack)},
    h(SubpageHead,{parent:(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"),title:(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"),onBack}),
    h(ModEntries,{ctx,modId:'core.performance',kind:'performances'}));
}
// 「物品 ›」 — the built-in item capability's four-state switch, placed like the sounds
// (it plays on the stage: greyed while 舞台模式 is off); the name and the quiet 「›」 open its page (StageItemsPage).
function StageItemsRow({ctx}) {
  const jump=React.useRef(null),missing=stageMissing('stage',ctx.active);
  React.useEffect(()=>{if(ctx.takeItemsFocus?.())jump.current?.focus?.();},[]);
  return h(SwitchRow,{label:(globalThis.__dshTavernT?.("common.5c2475c0") ?? "物品"),icon:'item',disabled:missing.length>0,help:missing.length?(globalThis.__dshTavernT?.("backgroundWait.d6e5de19") ?? "需要")+missing.map(k=>STAGE_NAMES[k]).join((globalThis.__dshTavernT?.("stageAssetPackCardUi.9a3eb340") ?? "和")):undefined,
    tag:stageSwitchTag(ctx,'items',(globalThis.__dshTavernT?.("common.5c2475c0") ?? "物品"),missing.length>0),onOpen:ctx.onItems?pressRowJump:undefined,
    status:ctx.onItems?h('button',{type:'button',ref:jump,className:'ap-kind-jump','aria-label':(globalThis.__dshTavernT?.("modConfigPages.64942b59") ?? "物品设置"),title:(globalThis.__dshTavernT?.("modConfigPages.64942b59") ?? "物品设置"),onClick:()=>ctx.onItems()},h(Glyph,{name:'chevRight'})):null});
}
// 「舞台模式 ›」 like 「配音 ›」 — the switch on the right, the name and the quiet
// 「›」 open the 舞台模式 page (导演模型 → 素材与模组初筛 → 可用演出 …; the director model is chosen there, default 跟随前台). Coming back
// from the page focuses the 「›」.
function StageModeJump({ctx}) {
  const jump=React.useRef(null);
  React.useEffect(()=>{if(ctx.takeEngineFocus?.())jump.current?.focus?.();},[]);
  return ctx.onEngine?h('button',{type:'button',ref:jump,className:'ap-kind-jump','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.ec69a10e") ?? "舞台模式设置"),title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.ec69a10e") ?? "舞台模式设置"),onClick:()=>ctx.onEngine()},h(Glyph,{name:'chevRight'})):null;
}
// 「自动素材 ›」: a stage core feature, not a mod. Four-state like the rest: the global layer is the stage's
// tavern-auto-cast section (getAutoCastSettings), the card layer stage.switches.autoCast; the host decides with
// effectiveAutoCast. It casts for the bubbles, so it is greyed while 对话气泡 is off. The 「›」 opens its page (生成策略).
const AUTO_CAST_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.05c8eda8") ?? "正文出现未准备素材的人物时，后台自动搜库或实时生成人设、立绘与声音，放进这张卡的「自动素材」包；会用到生图和后台模型。");
const AUTO_CAST_NEED=(globalThis.__dshTavernT?.("stageAssetPackCardUi.2717c379") ?? "自动素材给对话气泡里的人物配图和声音，要先打开对话气泡。");
// The slider shares its three levels across every part (auto-cast-priority.js AUTO_CAST_LEVELS).
const AUTO_CAST_LEVELS=[
  ['saving',(globalThis.__dshTavernT?.("stageAssetPackCardUi.a28efd69") ?? "节省"),'立绘只画故事的主要人物，表情多用平和顶替；路人用默认通用声音；BGM 只在曲库完全没有能用的曲子时才现写；背景只给反复回到的主要地点画。'],
  ['balanced',(globalThis.__dshTavernT?.("stageAssetPackCardUi.d86368ea") ?? "平衡"),'立绘也画会再出场的人物，常用表情补齐，路人一直借着通用角色；每个新人物挑一个贴合的声音；曲库没有合适的，或合适的一首近 12 轮里放了 3 次，就现写一首；故事停留的新地点没有合适的背景就画一张。'],
  ['aggressive',(globalThis.__dshTavernT?.("stageAssetPackCardUi.5a628f65") ?? "激进"),'说过话的人都画，用到的表情都补齐；声音同平衡；曲库里的曲子只是勉强凑合，或一首近 12 轮里放了 2 次，就现写一首贴合的；到一个新地点、已有背景只是凑合也画一张。']];
const AUTO_CAST_LEVEL_HELP='自动立绘、自动配音、自动 BGM、自动背景都按这一个策略决定多积极地出手，越往右生成得越多、花得越多。'+AUTO_CAST_LEVELS.map(([,label,words])=>label+'：'+words).join('');
const AUTO_CAST_DEFAULT={enabled:false,level:'balanced',voiceScope:'prefer-local',sprites:true,voices:true,music:false,backgrounds:false};
// The levels before (用到才生成 / 常用预备 / 整卡补全) show as the ones they now read as.
const autoCastLevel=level=>({late:'balanced',eager:'balanced',all:'aggressive'})[level]||level;
function autoCastLayers(ctx) { const global={...AUTO_CAST_DEFAULT,...ctx.writer.autoCast?.values}; return {global:{...global,level:autoCastLevel(global.level)},card:ctx.ext?.stage||{}}; }
function StageAutoCastRow({ctx}) {
  const jump=React.useRef(null),blocked=!ctx.active.dialogue,{global,card}=autoCastLayers(ctx),loading=!ctx.writer.autoCast;
  React.useEffect(()=>{if(ctx.takeAutoCastFocus?.())jump.current?.focus?.();},[]);
  const tag=h(StageSwitchTag,{name:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8c0ec588") ?? "自动素材"),global:global.enabled===true,card:card.switches?.autoCast,disabled:blocked||loading,
    writeCard:!ctx.cardMissing?value=>ctx.writer.write(ext=>stageSwitchPatch(ext,{autoCast:value})):undefined,writeGlobal:value=>ctx.writer.autoCastGlobal({enabled:value})});
  return h(SwitchRow,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8c0ec588") ?? "自动素材"),icon:'figures',disabled:blocked,help:blocked?AUTO_CAST_NEED:AUTO_CAST_HELP,tag,onOpen:pressRowJump,
    status:h('button',{type:'button',ref:jump,className:'ap-kind-jump','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.f859aa6b") ?? "自动素材设置"),title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f859aa6b") ?? "自动素材设置"),disabled:blocked,onClick:()=>ctx.onAutoCast()},h(Glyph,{name:'chevRight'}))});
}
// 自动素材's page: 「全局 | 本卡」 (ScopeSwitch) picks the layer a change goes to, like a mod's settings (ui-design §三.25–26);
// 生成策略 is one slider row, 自动立绘 / 自动配音 / 自动 BGM / 自动背景 one switch row each, every row with its override dot and reset. 本卡
// writes stage.autoCast.<key>, 全局 the section's <key>; the host reads them through effectiveAutoCast.
// Each part's row ends in the way to its service's settings: 「›」, or 「⚠ 去设置」 while the service is not set up
// (getAutoCastStatus services). 配图 is a section of the 设置 window, 语音合成 and 音乐生成 are on the 语音后端 page.
const AUTO_CAST_PARTS=[
  {key:'sprites',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f7e1d413") ?? "自动立绘"),service:(globalThis.__dshTavernT?.("imageSettings.71105975") ?? "配图设置"),
    help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.54f6bc66") ?? "新人物没有立绘时，后台按生成策略给他画人设图和各表情的立绘；走配图的生图渠道，按渠道计费。关掉后新人物一直借着通用角色的立绘。"),
    open:ctx=>ctx.nav?.openSettings?()=>ctx.nav.openSettings((globalThis.__dshTavernT?.("common.27848450") ?? "配图")):null},
  {key:'voices',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8cc0c172") ?? "自动配音"),service:(globalThis.__dshTavernT?.("ttsClient.049c7172") ?? "语音后端"),
    help:'给没有声音的新人物配音：按人设和语言搜音色库，默认优先用本机服务。搜不到时用同语言的通用声音；选了「仅本机」就不回落到在线声音。选声不收费。范围在下面的「新人物声音」里改。',
    open:ctx=>ctx.nav?.openTab?()=>openVoiceSettings(ctx.nav,null):null},
  {key:'music',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.0b7aed28") ?? "自动 BGM"),service:(globalThis.__dshTavernT?.("stageAssetPackCardUi.7c1787d4") ?? "音乐生成设置"),
    help:'曲库里没有合适的 BGM 时，后台按剧情现写一首，用音乐生成服务（如 Lyria）生成，每首计费，放进这张卡的「自动素材」包，下一轮起用上。多积极地现写看生成策略。默认关闭。',
    open:ctx=>ctx.nav?.openTab?()=>openVoiceSettings(ctx.nav,'music'):null},
  {key:'backgrounds',label:'自动背景',service:(globalThis.__dshTavernT?.("imageSettings.71105975") ?? "配图设置"),
    help:'正文来到一个没有合适背景的地点时（哪些地点值得画看生成策略），后台申请画一张无人物的背景，走配图的生图渠道，按张计费，放进这张卡的「自动素材」包，以后到同一地点直接复用。每轮最多一张，生成约一分钟，下一轮起用上。默认关闭。',
    open:ctx=>ctx.nav?.openSettings?()=>ctx.nav.openSettings((globalThis.__dshTavernT?.("common.27848450") ?? "配图")):null}];
function AutoCastPart({ctx,part,scope,global,card,services,loading}) {
  const own=scope==='card'?card.autoCast?.[part.key]!==undefined:global[part.key]!==AUTO_CAST_DEFAULT[part.key];
  const checked=(scope==='card'?card.autoCast?.[part.key]??global[part.key]:global[part.key])===true;
  const writeCard=value=>ctx.writer.write(ext=>stagePatch(ext,{autoCast:autoCastCardLayer(ext,part.key,value)}));
  const set=value=>scope==='card'?writeCard(value):ctx.writer.autoCastGlobal({[part.key]:value});
  const reset=()=>scope==='card'?writeCard(undefined):ctx.writer.autoCastGlobal({[part.key]:AUTO_CAST_DEFAULT[part.key]});
  const open=part.open(ctx);
  const jump=!open?null:services&&services[part.key]===false?h(HintLine,{key:'hint',link:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.63595e95") ?? "未配置"),label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.b1e2779d", { p0: part.service }) : (part.service+'（未配置）')),onAction:open}):
    h('button',{key:'jump',type:'button',className:'ap-kind-jump','aria-label':part.service,title:part.service,onClick:open},h(Glyph,{name:'chevRight'}));
  return h(InlineRow,{label:part.label,className:'fork-cfg-field ap-auto-cast-part',help:h(React.Fragment,null,h(Help,{text:part.help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: part.label }) : (part.label+' 说明'))}),own?h(OverrideDot,{layer:scope}):null)},
    h(Switch,{bare:true,label:part.label,checked,disabled:loading,onChange:set}),
    own?h(ResetButton,{label:scope==='card'?(globalThis.__dshTavernT?.("modConfigUi.ed48afc4") ?? "恢复为全局"):(globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认"),onClick:reset}):null,jump);
}
// The card layer stage.autoCast with one key set (undefined: removed); an emptied layer goes away.
function autoCastCardLayer(ext,key,value) {
  const next={...(ext?.stage?.autoCast||{})};
  if(value===undefined)delete next[key];else next[key]=value;
  return Object.keys(next).length?next:undefined;
}
// What 自动素材 tells the player on its page (getAutoCastStatus): the latest thing that did not work, in words (11-12: a
// refused write showed only in the host log). Bound packs not installed are not listed (删除).
const AUTO_CAST_PROBLEM={cast:(globalThis.__dshTavernT?.("stageAssetPackCardUi.5c3a2ea7") ?? "选角助理没跑成，这一轮的新人物都按新建处理"),write:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b3dbf4bd") ?? "没能写进自动素材包"),draw:(globalThis.__dshTavernT?.("stageAssetPackCardUi.c3cf5220") ?? "有一张图没画成")};
const AUTO_CAST_REASON={REVISION_CONFLICT:(globalThis.__dshTavernT?.("stageAssetPackCardUi.698ee51b") ?? "素材在别处改动过，下一轮会重新写"),ASSET_UNAVAILABLE:(globalThis.__dshTavernT?.("stageAssetPackCardUi.1e960789") ?? "要用的素材包读不到"),LIMIT_EXCEEDED:(globalThis.__dshTavernT?.("stageAssetPackCardUi.53db02ab") ?? "自动素材包超过了大小上限"),NOT_AUTHORIZED_WRITER:(globalThis.__dshTavernT?.("stageAssetPackCardUi.ecba71af") ?? "素材库没有开放自动写入")};
function autoCastNotes(status) {
  const notes=[],p=status?.problem;
  if(p){const when=new Date(p.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    notes.push(when+' '+AUTO_CAST_PROBLEM[p.kind]+(p.error?'：'+(AUTO_CAST_REASON[p.error.split(/[:：]/)[0].trim()]||p.error):''));}
  return notes;
}
// 生成策略's row: the shared Slider over the three stops (节省 · 平衡 · 激进), the stop's name beside it and its words as the
// slider's spoken value; (?) lists every stop.
function AutoCastLevel({value,dot,set,reset,scope}) {
  const at=Math.max(0,AUTO_CAST_LEVELS.findIndex(([v])=>v===value)),words=i=>AUTO_CAST_LEVELS[i][1]+'：'+AUTO_CAST_LEVELS[i][2];
  const label=globalThis.__dshTavernT?.("stageAssetPackCardUi.3b1f7cc4") ?? "生成策略";
  return h(InlineRow,{label,className:'fork-cfg-field ap-auto-cast-level',help:h(React.Fragment,null,h(Help,{text:AUTO_CAST_LEVEL_HELP,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.34892ec7") ?? "生成策略 说明")}),dot)},
    h(Slider,{label,value:at,min:0,max:AUTO_CAST_LEVELS.length-1,step:1,className:'fork-cfg-slider is-three-stops',
      valueText:words,output:i=>AUTO_CAST_LEVELS[i][1],onCommit:i=>set(AUTO_CAST_LEVELS[i][0])}),
    reset?h(ResetButton,{label:scope==='card'?(globalThis.__dshTavernT?.("modConfigUi.ed48afc4") ?? "恢复为全局"):(globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认"),onClick:reset}):null);
}
// focusPart: back from that part's service (StagePage took the return intent) — its row's way there takes the focus.
function StageAutoCastPage({ctx,focusPart,onBack}) {
  const root=React.useRef(null),[selectedScope,setScope]=React.useState(ctx.ext?.stage?.autoCast&&Object.keys(ctx.ext.stage.autoCast).length?'card':'global'),[status,setStatus]=React.useState(null);
  const scope=ctx.cardMissing?'global':selectedScope;
  React.useEffect(()=>{root.current?.querySelector('button')?.focus();},[]);
  React.useEffect(()=>{let live=true;ctx.binding.rpc('getAutoCastStatus',ctx.cardMissing?{}:{path:ctx.path}).then(value=>{if(live)setStatus(value);},()=>{});return ()=>{live=false;};},[ctx.path,ctx.cardMissing]);
  const notes=autoCastNotes(status);
  const {global,card}=autoCastLayers(ctx),own=scope==='card'?card.autoCast?.level!==undefined:global.level!==AUTO_CAST_DEFAULT.level;
  const value=autoCastLevel(scope==='card'?card.autoCast?.level??global.level:global.level),loading=!ctx.writer.autoCast;
  const writeCard=level=>ctx.writer.write(ext=>stagePatch(ext,{autoCast:autoCastCardLayer(ext,'level',level)}));
  const set=level=>scope==='card'?writeCard(level):ctx.writer.autoCastGlobal({level});
  const reset=()=>scope==='card'?writeCard(undefined):ctx.writer.autoCastGlobal({level:AUTO_CAST_DEFAULT.level});
  const dot=own?h(OverrideDot,{layer:scope}):null;
  return h('article',{ref:root,className:'ap-mod-detail ap-auto-cast-page',onKeyDown:subpageKeys(onBack)},
    h(SubpageHead,{parent:(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"),title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8c0ec588") ?? "自动素材"),help:h(Help,{text:AUTO_CAST_HELP,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.cf10f06a") ?? "自动素材 说明")}),onBack}),
    !ctx.cardMissing&&h('div',{className:'fork-cfg-scope-row'},h(ScopeSwitch,{value:scope,onChange:setScope,cardName:ctx.cardName})),
    loading?h(Loading,{shape:'fields'}):h(InlineGrid,{columns:1,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f859aa6b") ?? "自动素材设置"),className:'fork-cfg-list'},
      h(AutoCastLevel,{value,dot,set,reset:own?reset:null,scope}),
      AUTO_CAST_PARTS.map(part=>h(AutoCastPart,{key:part.key,ctx,part,scope,global,card,services:status?.services,loading}))),
    // 自动素材画风: the card detail's section (我的画风, per card on this machine, so outside 全局 | 本卡), here a group beside the
    // parts it paints.
    h(CardGenStyleSection,{level:2,foldKey:'stage:auto-cast-gen-style',cardPath:ctx.path,cardMissing:ctx.cardMissing,rpc:ctx.binding.rpc,openSettings:ctx.nav?.openSettings?()=>ctx.nav.openSettings((globalThis.__dshTavernT?.("common.27848450") ?? "配图")):undefined}),
    notes.map((text,index)=>h('p',{key:index,className:'ap-reading-note',role:'status'},h('span',null,text))));
}
// 可选声音: the voices the casting assistant may give a new figure. Preset 「默认」: every installed
// voice with a 使用情景 and every voice of the packs 通用声音 / 旁白 point at (defaultCastVoices → voiceAutoCast, the one rule
// library-search.js also reads). A row: ▶ · name +
// 语言 · its 使用情景 on a second line, edited in place (R23; one not written is a grey placeholder). The 使用情景 is the voice's
// own `guidance` (≤ 60 字), saved in its pack. With none, the head shows 「⚠ 未配置」.
const AUTO_CAST_VOICES_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.384cade9") ?? "素材助手给新人物配声音时，只从这里的声音里挑。「默认」自动包含写了使用情景的声音，以及通用声音、旁白声音所在素材包里的声音，不能逐个开关；想自己增减，先复制成新预设再改。");
function AutoCastVoices({ctx}) {
  const {binding}=ctx,[error,setError]=React.useState('');
  const list=useVoiceLoad(()=>binding.service.listVoiceCatalogue(),[binding],{keep:true}),preview=useVoicePreview(binding,null);
  const systemPacks=useSystemVoicePacks(binding),rows=list.value?defaultCastVoices(list.value,systemPacks):null;
  // Two voices of one name (each pack may have its own 「通用男性声音」) are told apart by their pack.
  const shared=new Set((rows||[]).map(v=>v.name).filter((name,i,all)=>all.indexOf(name)!==i));
  const save=async(v,text)=>{
    setError('');
    try{
      const pack=await binding.service.getPackSnapshot({packId:v.ref.packId}),spec={...pack.manifest.voiceLibrary.voices[v.ref.voiceId]};
      if(text)spec.guidance=text;else delete spec.guidance;
      await binding.service.savePackVoice({packId:v.ref.packId,expectedRevision:pack.revision,voiceId:v.ref.voiceId,voiceSpec:spec,confirmShared:true});
      list.reload();
    }catch(e){setError(voiceErrorText(e));}
  };
  const row=v=>{const key='auto:'+v.ref.packId+':'+v.ref.voiceId,spec=v.voiceSpec,src=spec.sources?.[spec.defaultSource],pack=shared.has(v.name)?v.packName:'';
    const play=src?.provider==='browser'?()=>preview.playBrowser(key,{voice:src.voiceName,language:spec.language,text:sampleText(spec.language)}):
      v.previewFigureId?()=>preview.play(key,{packId:v.ref.packId,figureId:v.previewFigureId,expectedRevision:v.revision,voiceSpec:spec},{label:v.name}):null;
    return h('li',{key,className:'ap-vx-auto-row'},
      h(VoiceRowPlay,{state:preview.of(key),label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackVoiceUi.4df00f1b", { p0: v.name }) : ('试听「'+v.name+'」')),disabled:!play||!binding.tts||!!voiceSourceUnset(src||{}),onClick:play||(()=>{})}),
      h('div',{className:'ap-vx-auto-main'},
        h('div',{className:'ap-vx-auto-name'},h('span',{className:'ap-vx-row-name'},v.name),h(VoiceLangChip,{tag:spec.language}),pack&&h('span',{className:'ap-vx-row-meta'},pack)),
        h(CommitInput,{className:'ap-vx-auto-guidance','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.bfb655e5", { p0: v.name+(pack?'（'+pack+'）':'') }) : (v.name+(pack?'（'+pack+'）':'')+'：使用情景')),value:spec.guidance||'',placeholder:(globalThis.__dshTavernT?.("stageAssetPackCardUi.14112321") ?? "适合什么样的人"),maxLength:60,onCommit:text=>save(v,text.trim())})));};
  const presets=h(VoiceOptionPick,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f0e88bd3") ?? "可选声音预设"),value:'default',options:[{id:'default',label:(globalThis.__dshTavernT?.("common.c8d09cf9") ?? "默认")}],onPick:()=>{}});
  // None yet: 「⚠ 未配置」 opens 舞台设置 › 配音, where 通用声音 / 旁白声音 are chosen (their packs' voices are the default set).
  const go=rows&&!rows.length&&ctx.onVoice?h(HintLine,{link:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.63595e95") ?? "未配置"),label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.cfcbcd93") ?? "配音设置（未配置）"),onAction:()=>ctx.onVoice()}):null;
  return h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.05828d8d") ?? "可选声音"),meta:rows?.length||undefined,foldKey:'auto-cast/voices',help:AUTO_CAST_VOICES_HELP,aside:go,action:presets,className:'ap-vx-auto'},
    error&&h('p',{className:'ap-alert',role:'alert'},error),
    list.error&&!list.value?h(VoiceLoadError,{error:voiceErrorText(list.error),retry:list.reload}):
    rows===null?h(VoiceLoading,{count:3}):rows.length?h('ul',{className:'ap-vx-rows','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.05828d8d") ?? "可选声音")},rows.map(row)):null,
    preview.dialog);
}
// the quiet 「›」 on a 基础设置 row — the 素材库 at that kind's tab (nav.openLibrary, the same
// deep link the library consumes) for the packs this card uses (全局 first, then 本卡). One pack opens directly; several
// list their names. Nothing when no pack the card uses has that kind or the library cannot be reached.
function stageKindPacks(ctx,kind) {
  const global=ctx.binding?.globalEnabledPackIds||[],bound=ctx.ext.assetBindings.boundPackIds;
  // 人物 are the pack's figures, not assets (the 素材清单 group of 人物 jumps there too).
  const has=pack=>packCount(pack,kind)>0;
  const used=ctx.packs.filter(pack=>!pack.error&&pack.manifest&&(global.includes(pack.manifest.id)||bound.includes(pack.manifest.id))&&has(pack));
  return [...used.filter(pack=>global.includes(pack.manifest.id)),...used.filter(pack=>!global.includes(pack.manifest.id))];
}
function StageKindJump({ctx,kind,label,packIds}) {
  // packIds (optional) narrows the choice to the packs a prompt group actually comes from.
  const packs=ctx.nav?.openLibrary?stageKindPacks(ctx,kind).filter(pack=>!packIds?.length||packIds.includes(pack.manifest.id)):[];
  if(!packs.length)return null;
  const go=pack=>ctx.nav.openLibrary({packId:pack.manifest.id,kind});
  const name=(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.ea3ef675", { p0: label }) : ('在舞台素材查看'+label));
  if(packs.length===1)return h('button',{type:'button',className:'ap-kind-jump','aria-label':name,title:name,onClick:()=>go(packs[0])},h(Glyph,{name:'chevRight'}));
  return h(Popover,{label:name,className:'ap-kind-jump-anchor',trigger:({toggle,open})=>h('button',{type:'button',className:'ap-kind-jump','aria-label':name,title:name,'aria-expanded':open,onClick:toggle},h(Glyph,{name:'chevRight'})),
    content:close=>packs.map(pack=>h(MenuItem,{key:pack.manifest.id,onClick:()=>{close();go(pack);}},pack.manifest.name))});
}


// 「当前素材包」 lists the packs this card uses as
// (global-first: 全局 rows first, then 本卡; each band keeps binding order, then global-only ones) the shared pack row with a read-only state tag. 「管理」 grows the same section in place into all
// installed packs with the state tag (search, kind tabs, 当前使用 frozen on top); 「完成」 shrinks it back. A pack name
// opens the shared pack modal. No undo; unbinding a pack that a character's figure comes from asks first.
// 当前素材包 and 导入导出 are one section, 「素材包 N (?)」. Its head
// holds 管理 · 导出 · 导入 (导入 = the 导入卡 ZIP flow). 导出 opens the one DSH card export sheet (DshCardExportSheet,
// below; the 人物卡库 「导出」 opens it too).
// a row is name, faces and the 全局 / 本卡 tag only — no size, no per-row
// 导出 icon (a single pack is exported from the 素材库). A pack that holds only 模组 is not listed: the 「模组」 section
// shows it.
const STAGE_PACKS_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.95429a0b") ?? "这张卡用到的素材包，「导出」把人物卡连同本卡素材包和模组打成 DSH 人物卡，「导入」打开卡片 ZIP。");
function StagePackSection({ctx,ready,state}) {
  const {binding,ext}=ctx,scope=usePackScope({binding,ctx,packs:ctx.packs});
  const [manage,setManage]=React.useState(false),[query,setQuery]=React.useState(''),[kind,setKind]=React.useState(''),[sort,setSort]=usePackSort(),frozen=React.useRef(null);
  const packs=ctx.packs.filter(p=>!stageWidgetOnlyPack(p)),hidden=new Set(ctx.packs.filter(stageWidgetOnlyPack).map(p=>p.manifest.id));
  // the private config carrier is deliberately absent from the public catalogue, not missing.
  if(ext.modConfigPackId)hidden.add(ext.modConfigPackId);
  const ids=packs.map(p=>p.manifest.id),byId=new Map(packs.map(p=>[p.manifest.id,p])),bound=ext.assetBindings.boundPackIds.filter(id=>!hidden.has(id)),global=binding.globalEnabledPackIds||[];
  const automaticRank=id=>global.includes(id)?0:byId.get(id)?.automatic?1:2;
  const effective=globalFirst([...bound,...ids.filter(id=>global.includes(id)&&!bound.includes(id))],global).sort((a,b)=>automaticRank(a)-automaticRank(b));
  if(manage&&!frozen.current)frozen.current=new Map(effective.map(id=>[id,automaticRank(id)]));if(!manage)frozen.current=null;
  // The card ZIP import: a picked file opens the 导入卡片 sheet (CardImportSheet, unchanged); 「换一个文件」 picks again.
  const picker=React.useRef(null),serial=React.useRef(0),pick=()=>picker.current?.click?.();
  const importFile=file=>{const key='card-import-'+(++serial.current);
    ctx.openLayer(close=>h(CardImportSheet,{key,binding,path:ctx.path,file,cardName:ctx.cardName,onPick:pick,onClose:close,onDone:()=>{close();ctx.writer.reload();state?.reload?.();}}));};
  const exportCard=()=>ctx.openLayer(close=>h(DshCardExportSheet,{binding,path:ctx.path,cardName:ctx.cardName,onClose:close}));
  // every row previews the pack's content after its name.
  const row=control=>id=>h(PackRow,{key:id,id,pack:byId.get(id),scope,kind:manage?kind:'',onOpen:(packId,k)=>ctx.openPack(packId,k),control,previews:true});
  const pass=packFilter(byId,query,kind);
  const head=!ready?null:manage?h(Button,{className:'ap-manage is-done','aria-expanded':true,onClick:()=>{setManage(false);setQuery('');setKind('');}},(globalThis.__dshTavernT?.("common.33246f6a") ?? "完成")):
    h('span',{className:'ap-pack-head-actions'},
      h(Button,{className:'ap-manage','aria-expanded':false,onClick:()=>{setManage(true);setQuery('');setKind('');}},(globalThis.__dshTavernT?.("common.4989b5cf") ?? "管理")),
      h(Button,{className:'ap-manage','aria-haspopup':'dialog',onClick:exportCard},(globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
      // UI standard §三.20 (acceptance U10): at most two .ap-manage buttons — 导入 (the card ZIP) moves into the heading's ⋯.
      h(Popover,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.c5622030") ?? "素材包操作"),className:'ap-pack-more',
        trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.c5622030") ?? "素材包操作"),'aria-haspopup':'menu','aria-expanded':open,onClick:toggle}),
        content:close=>[h(MenuItem,{key:'import',onClick:()=>{close();pick();}},(globalThis.__dshTavernT?.("common.60e2bcad") ?? "导入"))]}));
  return h(StageSection,{title:(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),meta:manage?ids.length:effective.length,help:STAGE_PACKS_HELP,className:'ap-pack-section',action:head,reveal:manage},
    ready&&h('input',{ref:picker,type:'file',accept:'.zip',hidden:true,tabIndex:-1,'aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.94e77f78") ?? "导入卡 ZIP"),onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)importFile(file);}}),
    !ready?h('p',{className:'ap-empty'},(globalThis.__dshTavernT?.("assetPackUi.15c73d81") ?? "素材插件不可用")):manage?h(React.Fragment,null,
      // the kind filter and sort sit on the search row, as in the library.
      h('div',{className:'ap-pack-toolbar'},h(PackSearchBox,{label:(globalThis.__dshTavernT?.("assetPackUi.ea7fa6ac") ?? "搜索素材包"),value:query,onChange:setQuery}),packs.length>0&&h(KindSortTools,{packs,kind,setKind,sort,onSort:setSort})),
      // one flat list like the library — 全局 → 本卡 → 关闭 (frozen while managing), sorted.
      h(PackList,{ids:orderPacks([...ids,...[...frozen.current.keys()].filter(id=>!byId.has(id)&&effective.includes(id))].filter(pass),{byId,sort,kind,rank:id=>frozen.current.get(id)??3}),render:row(),
        empty:h(EmptyState,{noun:(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),query,filter:kind&&kinds[kind],text:!query.trim()&&kind?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.d0cc86a8", { p0: kinds[kind] }) : ('没有含「'+kinds[kind]+'」的素材包')):undefined,onClear:()=>{setQuery('');setKind('');}})}),
      ctx.nav?.openLibrary&&h('p',{className:'ap-more-link'},h(Button,{className:'ap-inline-link',onClick:()=>ctx.nav.openLibrary({})},(globalThis.__dshTavernT?.("stageAssetPackCardUi.387a85dc") ?? "去舞台素材安装或新建 ›")))):
    effective.length?h('ul',{className:'ap-pack-list is-current','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.03fb22dc") ?? "当前素材包")},effective.map(row('static'))):h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.07b15858") ?? "未使用素材包")}),
    h(ErrorBox,{error:scope.error}));
}
// 导出 DSH 人物卡 — the one card export with its packs and world books (core rpc exportLibraryCard → card-files.js
// exportCardFile). Two groups of ticks, each folding under its heading (StageSection, folded by default when long; a long
// list scrolls inside the group): 素材包 — the card's bound packs with sizes, all checked; an unchecked pack stays home and also leaves
// the exported card's bindings (packIds); figures go with their pack. 世界书 — the books bound to the card (主书 first),
// all checked; only the checked ones are merged into the exported card (worldBooks). No cover or card name on top: the
// sheet is the settings and the lists, compact.
// 导出 first asks where to save (binding.pickSave, the native save-as dialog; none on phones), then the host packs (and
// encrypts) the card into a transfer file as a job (binding.exportCard: its progress is bytes done of the total and the
// pack being written; the host is the one place it is counted), then the file is saved through binding.download with
// its bytes. The progress sits above the buttons, never under the lists: percent, what is being done, time used and left.
// 取消导出 stops the host job or the save and discards the unfinished write. When done the sheet says
// where the file went; a failure says the step, the file and the system's reason (the host's sentence for packing and
// encrypting, the browser's for saving), never a bare 「请重试」.
// The one 导出 for every format: 导出格式 is a menu (DSH 人物卡 by default; what each carries is in its 「?」); a DSH
// card has 设置密码: typed, the export is encrypted (the button says 加密导出); empty, a plain one; and, with packs ticked,
// 压缩素材, a menu like 导出格式 (压缩 by default, 主人 11-26; ⚠ on 不压缩 when the ticked packs are over the import
// limit): the host converts their media as it exports (export-compress.js; media already compressed goes as it is), the
// bar says 正在压缩 first, and when done the sheet says the packs' size before and after and how many it left as they were.
// Rows: 导出格式 → 导出方式 → 版本 → 设置密码 → 压缩素材.
// 素材包 go with a DSH card only; 世界书 with every format (JSON / PNG go through the card-export route with the chosen books,
// saved with their bytes counted). `hasImage` false: the card has no cover, so no PNG.
const DSHCARD_FORMATS={dshcard:{label:(globalThis.__dshTavernT?.("cardLibrary.3540fc1e") ?? "DSH 人物卡"),note:(globalThis.__dshTavernT?.("stageAssetPackCardUi.bffddbb9") ?? "带素材包、插件和世界书，可以加密、压缩素材"),extension:'.dshcard',description:(globalThis.__dshTavernT?.("cardLibrary.3540fc1e") ?? "DSH 人物卡"),type:'application/zip'},
  json:{label:'JSON',note:(globalThis.__dshTavernT?.("stageAssetPackCardUi.9d30f1f9") ?? "只有卡片数据和世界书"),extension:'.json',description:(globalThis.__dshTavernT?.("cardLibrary.5e57a324") ?? "JSON 人物卡"),type:'application/json'},
  png:{label:'PNG',note:(globalThis.__dshTavernT?.("stageAssetPackCardUi.1eab087c") ?? "封面图里带卡片数据和世界书"),extension:'.png',description:(globalThis.__dshTavernT?.("cardLibrary.a77b5c33") ?? "PNG 人物卡"),type:'image/png'}};
// the asset library's import budget (budget.js PACK_BUDGET.spoolBytes; tests/export-compress.test.mjs keeps them equal).
const DSHCARD_IMPORT_LIMIT=8*1024**3;
// the rates are export-compress.js EXPORT_AUDIO_KBPS (the same test keeps them equal).
const DSHCARD_COMPRESS_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.9a0d3f24") ?? "导出时把随卡素材包里的素材压小，本机的原文件不变。图片转成 WebP（质量 80），音乐转成 Opus 96 kbps、环境音 80 kbps；口型和眨眼贴片保持无损，音效和配音参考不压。已经压缩过的素材原样带走，不会再压一次。");
const DSHCARD_COMPRESS_OPTIONS=[{value:'on',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.4b8163f5") ?? "压缩")},{value:'off',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a8bc90c8") ?? "不压缩")}];
// A card's 自动素材 pack (the library marks it `automatic`: its autoWrite names the card) starts unticked:
// what the stage wrote while playing is the player's own, not the card's; ticking it sends it along.
const dshCardPackStartsLeft=pack=>pack.automatic===true;
// A pack the card binds that this machine does not have (the host's `available` false): greyed and left home, its tick
// disabled; its 「本机没有」 tag explains on hover, focus or tap. Leaving it out drops it from the exported card.
const dshCardPackMissing=pack=>pack.available===false;
const DSHCARD_MISSING_HELP='这张卡记着要用这个包，但本机找不到。一般是在程序外（比如资源管理器里）把包挪走、改名或删掉了；也可能是导入了旧版本导出的卡，那时导出不带包也会留下记录。把包装回来就能一起导出；不带它也能照常导出，导出的卡不会再记着它。';
// the card's 玩法设置 pack (modConfigPackId, `required`) may stay home too; unticked, its row says what that costs.
const DSHCARD_CONFIG_LEFT='不带它，对方导入后这张卡的玩法设置会用不到这个包';
const DSHCARD_FAILURE={TAVERN_NOT_FOUND:(globalThis.__dshTavernT?.("stageAssetPackCardUi.2dbbb18e") ?? "找不到这张人物卡。"),REVISION_CONFLICT:(globalThis.__dshTavernT?.("stageAssetPackCardUi.cfc0ffe1") ?? "人物卡刚刚改过，请再导出一次。")};
// a failed save says its own cause and what helps with that cause (pack-transport.js saveExportFile). The browser may
// leave its 「….crswap」 working file beside the target; the page cannot reach it, so the sentence names it.
const DSHCARD_SAVE_FAILURE={
  QuotaExceededError:()=>(globalThis.__dshTavernT?.("stageAssetPackCardUi.8d7e2886") ?? "保存位置空间不够。清出空间或换个保存位置后再导出一次。"),
  NoModificationAllowedError:error=>(globalThis.__dshTavernT?.("stageAssetPackCardUi.b63c61d5") ?? "文件写到一半被别的程序占住了（常见是杀毒软件在扫描刚写入的文件，「下载」文件夹里最容易碰到）")+(error.tries?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.649f254e", { p0: error.tries }) : ('，自动重试 '+error.tries+' 次都没写完')):'')+(globalThis.__dshTavernT?.("stageAssetPackCardUi.3e590df3") ?? "。换一个不在「下载」里的文件夹再导出一次。")};
const dshCardFailure=(error,saving)=>DSHCARD_FAILURE[error?.code]||(error?.step?error.message:saving
  ?(globalThis.__dshTavernT?.("stageAssetPackCardUi.830b3106") ?? "保存文件时出错：")+(DSHCARD_SAVE_FAILURE[error?.name]?.(error)||(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.87ee52c7", { p0: (error?.name&&error.name!=='Error'?error.name+' ':'')+String(error?.message||error) }) : ((error?.name&&error.name!=='Error'?error.name+' ':'')+String(error?.message||error)+'。请再导出一次。')))
    +(globalThis.__dshTavernT?.("stageAssetPackCardUi.74647081") ?? "没写完的文件已删除；如果文件夹里留下了同名的 .crswap 文件，可以直接删掉。")
  :playerErrorText(error,{fallback:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.b147868b", { p0: String(error?.message||error) }) : ('导出时出错：'+String(error?.message||error)))}));
const dshCardClock=ms=>{const s=Math.max(0,Math.round(ms/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};
// 导出方式: 完整包, or an 更新包 on top of a release the card was exported as before (card-files.js listCardReleases): it
// leaves out the pack files that release brought, and the player who has it updates the card with it (更新这张卡).
// A file sent before releases were recorded becomes one through 「用以前发出的文件作基础…」 (only its pack lists are read).
// 版本 is the card's character_version; after a release it suggests the next one (1.0 → 1.1), saved when exporting.
const DSHCARD_BASE_FILE='#file';
const DSHCARD_BASE_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.c1f0a5e4") ?? "更新包只带这张卡和对方还没有的素材文件。对方要已经装过所选的那一版，在人物卡库用它更新这张卡。");
// 清空记录: forget every release of the card (no update package can then be made on an earlier version).
const dshCardReleaseName=release=>(release.version?'v'+release.version:(globalThis.__dshTavernT?.("stageAssetPackCardUi.fb6d6cc3") ?? "未标版本"))+'　'+dshCardStamp(release.exportedAt)+(release.source==='file'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.b6abda5e") ?? "（来自文件）"):'');
const dshCardStamp=ms=>{const at=new Date(ms),two=n=>String(n).padStart(2,'0');return (at.getMonth()+1)+'-'+at.getDate()+' '+two(at.getHours())+':'+two(at.getMinutes());};
const dshCardNextVersion=version=>{const match=/^(.*?)(\d+)(\D*)$/.exec(version);return match?match[1]+(Number(match[2])+1)+match[3]:version;};
const dshCardReleaseLabel=release=>{const at=new Date(release.exportedAt);return (globalThis.__dshTavernT?.("stageAssetPackCardUi.dba01a5d") ?? "更新包，相对 ")+(release.version?'v'+release.version:(globalThis.__dshTavernT?.("stageAssetPackCardUi.79ab42fb") ?? "上一版"))+'（'+(at.getMonth()+1)+'-'+at.getDate()+(release.source==='file'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.9badab4b") ?? "，来自文件"):'')+'）';};
// an earlier export read back as a base: uploaded in pieces (the card-archive upload, any size), then only its lists read.
async function dshCardUploadRelease(file){
  const route='/api/dsh-tavern/card-upload',size=16*1024**2;let uploadId;
  for(let offset=0;offset<file.size||offset===0;offset+=size){
    const query=new URLSearchParams({purpose:'card-archive',size:String(file.size),offset:String(offset),...(uploadId?{uploadId}:{})});
    const response=await fetch(route+'?'+query,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file.slice(offset,offset+size)});
    const reply=await response.json().catch(()=>null);
    if(!reply?.ok)throw new Error(reply?.error||(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.4de32a66", { p0: response.status }) : ('上传失败（HTTP '+response.status+'）')));
    uploadId=reply.uploadId;
    if(offset+size>=file.size)break;
  }
  return uploadId;
}
const DSHCARD_LONG=8;
function dshCardBooks(binding) {
  const bound=binding?.binding;
  return (!bound||bound.kind==='none'?[]:bound.kind==='multiple'?bound.books:[bound]).filter(book=>book.available);
}
// An export outlives its sheet: closing the sheet, switching the side tab or the view being rebuilt never stops it (a
// silently cancelled save left a half-written .crswap and no word, 11-24); only 取消导出 does. Each card's last export is
// kept here ({work, problem, saved}) so the sheet opened again shows where it is or how it ended; closing a finished one
// forgets it.
const DSHCARD_IDLE={work:null,problem:'',saved:null},dshCardJobs=new Map(),dshCardListeners=new Set();
function dshCardPut(path,job,patch){
  if(dshCardJobs.get(path)!==job)return;
  job.view={...job.view,...(typeof patch==='function'?patch(job.view):patch)};
  dshCardListeners.forEach(fn=>fn());
}
function dshCardStart(path,job){dshCardJobs.set(path,job);dshCardListeners.forEach(fn=>fn());return job;}
function useDshCardJob(path){
  const read=()=>dshCardJobs.get(path)?.view||DSHCARD_IDLE;
  const [view,setView]=React.useState(read);
  React.useEffect(()=>{const listen=()=>setView(read());dshCardListeners.add(listen);listen();return()=>{dshCardListeners.delete(listen);};},[path]);
  return view;
}
function DshCardExportSheet({binding,path,cardName,hasImage,onClose}) {
  const state=useLoad(binding,async()=>{
    const [scope,rows,books,releases]=await Promise.all([binding.rpc('listCardExportPacks',{path}),loadPackRows(binding),binding.rpc('getWorldBookBinding',{cardPath:path}),binding.rpc('listCardReleases',{path})]);
    const byId=new Map(rows.filter(p=>!p.error).map(p=>[p.manifest.id,p]));
    const packs=scope.packs.map(({id,title,required,available})=>{
      const row=byId.get(id);
      return {...row,manifest:row?.manifest||{id,name:title||(available===false?'未知素材包':(globalThis.__dshTavernT?.("assetPackUi.7e1eb819") ?? "无法读取的素材包"))},required,available};
    });
    return {packs,books:dshCardBooks(books).map(book=>({...book,key:JSON.stringify(book.source)})),version:releases.version,releases:releases.releases};
  },[path]);
  // leftPacks: the packs that stay home; null until the player ticks one, the 自动素材 packs meanwhile (dshCardPackStartsLeft).
  const [leftChoice,setLeftPacks]=React.useState(null),[leftBooks,setLeftBooks]=React.useState(()=>new Set());
  const {work,problem,saved}=useDshCardJob(path);
  const say=view=>dshCardStart(path,{view:{...DSHCARD_IDLE,...view}});
  const [format,setFormat]=React.useState('dshcard'),[password,setPassword]=React.useState(''),[compress,setCompress]=React.useState(true);
  const [base,setBase]=React.useState(''),[typedVersion,setVersion]=React.useState(null),[adding,setAdding]=React.useState(false),[estimate,setEstimate]=React.useState(null),[asking,setAsking]=React.useState(false);
  const baseFile=React.useRef(null);
  // a password typed is the encryption: none, no encryption.
  const dsh=format==='dshcard',encrypt=dsh&&password.length>0,file=DSHCARD_FORMATS[format];
  // closing a finished export forgets it; one still running goes on (the top of DshCardExportSheet).
  const close=()=>{const current=dshCardJobs.get(path);if(current&&!current.view.work)dshCardJobs.delete(path);onClose();};
  const value=state.value,packs=value?.packs||[],books=value?.books||[];
  // every pack the card binds goes along unless unticked; a widget-only one is chosen in the 模组 section and goes, without a switch.
  // A missing one always stays home.
  const missing=packs.filter(dshCardPackMissing).map(p=>p.manifest.id);
  const switchable=packs.filter(p=>!dshCardPackMissing(p)&&!stageWidgetOnlyPack(p)).map(p=>p.manifest.id);
  const leftPacks=new Set([...(leftChoice??packs.filter(p=>switchable.includes(p.manifest.id)&&dshCardPackStartsLeft(p)).map(p=>p.manifest.id)),...missing]);
  const picked=packs.filter(p=>!leftPacks.has(p.manifest.id));
  const sizes=packs.map(stagePackBytes),total=picked.reduce((sum,pack)=>sum+(stagePackBytes(pack)||0),0);
  const compressing=dsh&&compress&&picked.length>0;
  const releases=value?.releases||[],release=releases.find(r=>r.id===base)||null,updating=dsh&&!!release&&picked.length>0;
  const savedVersion=value?.version||'',version=typedVersion??(releases[0]&&releases[0].version===savedVersion?dshCardNextVersion(savedVersion):savedVersion);
  const pickedIds=picked.map(p=>p.manifest.id).join(',');
  async function clearReleases(){
    await binding.rpc('clearCardReleases',{path});
    setBase('');await state.reload();
  }
  React.useEffect(()=>{
    setEstimate(null);if(!updating)return;let live=true;
    binding.rpc('estimateCardUpdate',{path,releaseId:base,packIds:pickedIds.split(',')}).then(next=>{if(live)setEstimate(next);},()=>{});
    return()=>{live=false;};
  },[updating,base,pickedIds]);
  function chooseBase(next){
    if(next===DSHCARD_BASE_FILE){baseFile.current?.click();return;}
    setBase(next);const chosen=releases.find(r=>r.id===next);
    // the same 压缩素材 as the base: otherwise every compressed file differs from what the player has.
    if(chosen&&typeof chosen.compressed==='boolean')setCompress(chosen.compressed);
  }
  async function addBaseFile(file){
    if(!file)return;setAdding(true);say({});
    try{
      const uploadId=await dshCardUploadRelease(file);
      const {release:added}=await binding.rpc('addCardReleaseUpload',{path,uploadId,name:file.name,...(password?{password}:{})});
      await state.reload();setBase(added.id);
    }catch(error){say({problem:/TAVERN_CARD_PASSWORD_(REQUIRED|INVALID)/.test(error?.code||'')?(globalThis.__dshTavernT?.("stageAssetPackCardUi.ef1d14bf") ?? "这个文件加了密码：先在「设置密码」填上它的密码，再选一次。"):dshCardFailure(error)});}
    finally{setAdding(false);}
  }
  const toggle=(current,id)=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;};
  const flipPack=id=>setLeftPacks(toggle(leftPacks,id)),flipBook=key=>setLeftBooks(current=>toggle(current,key));
  const allPacks=switchable.every(id=>!leftPacks.has(id)),allBooks=leftBooks.size===0;
  // `saved`: where the file went ({names, picked}), shown in place of the progress until the sheet is closed.
  const picking=React.useRef(false);
  function stop(){const current=dshCardJobs.get(path);if(!current?.controller||!current.view.work)return;current.cancelled=true;current.controller.abort();}
  async function run(){
    if(work||picking.current||!value)return;
    say({});
    // the save-as dialog needs the click's activation, so it opens before anything is fetched; closing it is no error.
    let target=null;picking.current=true;
    const name=(cardName||(globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"))+(dsh&&version?'-v'+version:'')+(updating?(globalThis.__dshTavernT?.("stageAssetPackCardUi.051c8bf9") ?? "-更新包"):'')+(encrypt?(globalThis.__dshTavernT?.("cardLibrary.2f0a5f59") ?? "-加密"):'');
    try{target=binding.pickSave?await binding.pickSave({name,description:file.description,extension:file.extension,type:file.type}):null;}
    catch(error){if(error?.name!=='AbortError')say({problem:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e95aa5ed") ?? "没能打开保存位置，请重试。")});return;}
    finally{picking.current=false;}
    const startedAt=Date.now();
    const current=dshCardStart(path,{controller:new AbortController(),cancelled:false,view:{...DSHCARD_IDLE,work:{stage:'pack',done:0,total:0,pack:'',startedAt,stageAt:startedAt}}});
    const put=patch=>dshCardPut(path,current,patch),setWork=next=>put(view=>({work:typeof next==='function'?next(view.work):next}));
    let saving=false,loaded=0,filename='';
    // how the save ended goes to the host log too: the one record left once the page is gone.
    const tell=(outcome,total,reason)=>{if(saving)void binding.rpc?.('cardExportSaved',{outcome,filename,loaded,total,...(reason?{reason}:{})}).catch(()=>{});};
    try{
      const worldBooks=leftBooks.size?books.filter(book=>!leftBooks.has(book.key)).map(book=>book.source):undefined;
      if(dsh&&version!==savedVersion)await binding.rpc('setCardVersion',{path,version});
      // the host's own count while a DSH card packs (and encrypts); polled, never guessed. JSON / PNG are small: the route
      // builds them as the file is fetched, so the save step is all there is.
      // 压缩素材 has its own bar; packing starts its clock again when it ends (packing and encrypting share one bar).
      const result=dsh?await binding.exportCard({path,...(leftPacks.size?{omitPackIds:[...leftPacks]}:{}),...(worldBooks?{worldBooks}:{}),...(encrypt?{password}:{}),...(compressing?{compress:true}:{}),...(updating?{baseRelease:base}:{})},{signal:current.controller.signal,
        onProgress:progress=>setWork(w=>w&&w.stage!=='save'?{...w,...progress,startedAt:w.startedAt,stageAt:w.stage==='compress'&&progress.stage!=='compress'?Date.now():w.stageAt}:w)})
        :{downloadUrl:'/api/dsh-tavern/card-export?'+new URLSearchParams({path,format,...(worldBooks?{worldBooks:JSON.stringify(worldBooks)}:{})}),filename:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8a6caaa8", { p0: file.extension }) : ('人物卡'+file.extension)),bytes:0};
      if(current.cancelled)throw Object.assign(new Error('cancelled'),{name:'AbortError'});
      saving=true;filename=result.filename;const at=Date.now();
      setWork({stage:'save',done:0,total:result.bytes,pack:'',startedAt,stageAt:at});
      const done=await binding.download({url:result.downloadUrl,filename:result.filename,size:result.bytes},{target,name,signal:current.controller.signal,
        onProgress:next=>{loaded=next.loaded;setWork(w=>w&&{...w,done:next.loaded,total:next.total||result.bytes});}});
      tell(done.picked?'saved':'download-started',result.bytes);
      const shrunk=result.compressed;
      const update=result.update?(globalThis.__dshTavernT?.("stageAssetPackCardUi.c78fbc7c") ?? "这是相对 ")+(result.update.base?'v'+result.update.base:(globalThis.__dshTavernT?.("stageAssetPackCardUi.79ab42fb") ?? "上一版"))+(globalThis.__dshTavernT?.("stageAssetPackCardUi.dc14463d") ?? " 的更新包，省掉了对方已有的 ")+result.update.omitted+(globalThis.__dshTavernT?.("stageAssetPackCardUi.f84e2264") ?? " 个文件。"):'';
      const detail=!dsh?'':(globalThis.__dshTavernT?.("stageAssetPackCardUi.3692be17") ?? " 文件 ")+stageBytesText(result.bytes)+'。'+update+(shrunk?(globalThis.__dshTavernT?.("stageAssetPackCardUi.5cba7eb8") ?? "素材从 ")+stageBytesText(shrunk.beforeBytes)+(globalThis.__dshTavernT?.("stageAssetPackCardUi.82ad9fef") ?? " 压到 ")+stageBytesText(shrunk.afterBytes)+'。'+(shrunk.skipped?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.f0d320d1", { p0: shrunk.skipped }) : ('已跳过 '+shrunk.skipped+' 个已压缩素材。')):'')+(shrunk.ffmpeg?'':(globalThis.__dshTavernT?.("stageAssetPackCardUi.3a0a2221") ?? "没找到 ffmpeg，音频没有压缩。")):(globalThis.__dshTavernT?.("stageAssetPackCardUi.09982209") ?? "素材未压缩。"));
      put({saved:{...done,said:done.said+detail}});
    }catch(error){
      tell(current.cancelled?'cancelled':'failed',current.view.work?.total,current.cancelled?'':(error?.name?error.name+' ':'')+String(error?.message||error));
      // Never remove an existing export when the new one was not committed.
      if(!saving&&target?.empty)await target.file.remove?.().catch(()=>{});
      put(current.cancelled?{saved:{said:(globalThis.__dshTavernT?.("stageAssetPackCardUi.121dcdc3") ?? "已取消导出，没有保存新文件。"),cancelled:true}}:{problem:dshCardFailure(error,saving)});
    }
    finally{put({work:null});}
  }
  const check=(on,label,onClick)=>h('button',{type:'button',role:'checkbox',className:'ap-pack-check','aria-checked':on,'aria-label':label,disabled:!onClick||!!work,onClick},
    h('span',{className:'ap-check-mark','aria-hidden':true},on&&h(Glyph,{name:'check'})));
  const allButton=(all,label,onClick)=>h(Button,{className:'ap-manage',disabled:!!work,onClick,'aria-label':(all?(globalThis.__dshTavernT?.("assetPackUi.ba20eba2") ?? "全不选"):(globalThis.__dshTavernT?.("common.3e44b2a9") ?? "全选"))+label},all?(globalThis.__dshTavernT?.("assetPackUi.ba20eba2") ?? "全不选"):(globalThis.__dshTavernT?.("common.3e44b2a9") ?? "全选"));
  const group=(key,title,count,meta,help,action,list)=>h(StageSection,{key,title,meta,help,action,level:2,foldKey:'dshcard-export:'+key,defaultFolded:count>DSHCARD_LONG,className:'ap-dshcard-group'},list);
  const formats=Object.entries(DSHCARD_FORMATS).map(([key,f])=>({value:key,label:f.label,...(key==='png'&&hasImage===false?{disabled:true,title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a7bc48f8") ?? "这张卡没有封面")}:{})}));
  const options=h('div',{className:'ap-dshcard-options'},
    h(InlineField,{kind:'menu',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.3b1cd5cc") ?? "导出格式"),help:h(Help,{text:Object.values(DSHCARD_FORMATS).map(f=>h('span',{key:f.label},f.label+'：'+f.note+'。')),label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a93b9bdc") ?? "导出格式 说明")}),value:format,options:formats,disabled:!!work,onCommit:setFormat,className:'ap-dshcard-field'}),
    dsh&&packs.length>0&&h(InlineField,{kind:'menu',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.2aea689a") ?? "导出方式"),help:h(Help,{text:DSHCARD_BASE_HELP,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.6647d5fb") ?? "导出方式 说明")}),value:base,disabled:!!work||adding,onCommit:chooseBase,className:'ap-dshcard-field',
      options:[{value:'',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.edfafecc") ?? "完整包")},...releases.map(r=>({value:r.id,label:dshCardReleaseLabel(r)})),{value:DSHCARD_BASE_FILE,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b70e27d2") ?? "用以前发出的文件作基础…")}],
      trail:adding?h('span',{className:'ap-pack-size'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.d4405fc5") ?? "正在读取文件…")):updating&&estimate?h('span',{className:'ap-pack-size'},estimate.bytes?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.969996ca", { p0: stageBytesText(estimate.bytes) }) : ('新素材约 '+stageBytesText(estimate.bytes))):(globalThis.__dshTavernT?.("stageAssetPackCardUi.000a610f") ?? "素材没有变化")):null}),
    dsh&&h(InlineField,{kind:'text',label:(globalThis.__dshTavernT?.("assetPackCatalogueUi.989d1aff") ?? "版本"),value:version,placeholder:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f2a91706") ?? "例如 1.0"),disabled:!!work,live:true,onCommit:setVersion,className:'ap-dshcard-field'}),
    dsh&&h('input',{ref:baseFile,type:'file',accept:'.dshcard',hidden:true,tabIndex:-1,'aria-hidden':true,onChange:e=>{const file=e.target.files?.[0];e.target.value='';void addBaseFile(file);}}),
    dsh&&h(InlineField,{kind:'text',secret:true,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.364ecf15") ?? "设置密码"),help:h(Help,{text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.48f2210b") ?? "填写密码时会加密角色卡后导出，导入时要输这个密码，忘了就打不开。留空时放弃加密。"),label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.669f6b9e") ?? "设置密码 说明")}),value:password,placeholder:(globalThis.__dshTavernT?.("stageAssetPackCardUi.db45cea4") ?? "留空时放弃加密"),disabled:!!work,live:true,trim:false,onCommit:setPassword,className:'ap-dshcard-field ap-dshcard-password'}),
    dsh&&picked.length>0&&h(InlineField,{kind:'menu',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e72679f4") ?? "压缩素材"),help:h(Help,{text:DSHCARD_COMPRESS_HELP,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.3dfe036a") ?? "压缩素材 说明")}),value:compress?'on':'off',options:DSHCARD_COMPRESS_OPTIONS,disabled:!!work,onCommit:next=>setCompress(next==='on'),className:'ap-dshcard-field',
      trail:!compress&&total>DSHCARD_IMPORT_LIMIT?h('span',{className:'ap-dshcard-warn',title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.608acb38", { p0: stageBytesText(DSHCARD_IMPORT_LIMIT) }) : ('所选素材超过导入上限 '+stageBytesText(DSHCARD_IMPORT_LIMIT)+'，对方可能导不进来'))},(globalThis.__dshTavernT?.("stageAssetPackCardUi.68dcb2eb") ?? "⚠ 超过导入上限，建议压缩")):null}));
  const body=state.error?h(ErrorBox,{error:state.error,reload:state.reload}):!value?h(Loading,{shape:'rows',count:3,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.bcf0369c") ?? "正在读取素材包…")}):h(React.Fragment,null,
    dsh&&packs.length>0&&group('packs',(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),packs.length,(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.152b203b", { p0: picked.length, p1: packs.length, p2: total>0?' · '+stageBytesText(total):'' }) : ('已选 '+picked.length+'/'+packs.length+(total>0?' · '+stageBytesText(total):''))),
      (globalThis.__dshTavernT?.("stageAssetPackCardUi.04907cf9") ?? "勾选的素材包随卡导出，人物跟着所在的素材包走；没勾的留在本机，导出的卡也不再使用它。"),
      switchable.length>0&&allButton(allPacks,(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),()=>setLeftPacks(new Set(allPacks?switchable:[]))),
      h('ul',{className:'ap-dshcard-list','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.18908852") ?? "随卡素材包")},packs.map((pack,index)=>{
        const id=pack.manifest.id,lost=dshCardPackMissing(pack),left=leftPacks.has(id);
        return h('li',{key:id,className:'ap-pack-row ap-dshcard-row'+(lost?' is-missing':'')},
          check(!left,pack.manifest.name,switchable.includes(id)?()=>flipPack(id):null),
          pack.required&&left&&!lost?h('span',{className:'ap-dshcard-name has-note'},h('span',{className:'ap-dshcard-title',title:pack.manifest.name},pack.manifest.name),h('span',{className:'ap-dshcard-note'},DSHCARD_CONFIG_LEFT))
            :h('span',{className:'ap-dshcard-name',title:pack.manifest.name},pack.manifest.name),
          lost?h(Help,{face:'本机没有',faceClassName:'ap-dshcard-missing',label:'本机没有 说明',text:DSHCARD_MISSING_HELP,prefer:'up'}):sizes[index]&&h('span',{className:'ap-pack-size'},stageBytesText(sizes[index])));
      }))),
    books.length>0&&group('books',(globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"),books.length,(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.7f6cfab2", { p0: books.length-leftBooks.size, p1: books.length }) : ('已选 '+(books.length-leftBooks.size)+'/'+books.length)),(globalThis.__dshTavernT?.("stageAssetPackCardUi.051a2273") ?? "勾选的世界书合并进导出的卡；没勾的不带走。"),
      allButton(allBooks,(globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"),()=>setLeftBooks(allBooks?new Set(books.map(book=>book.key)):new Set())),
      h('ul',{className:'ap-dshcard-list','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.0fb05215") ?? "随卡世界书")},books.map((book,index)=>h('li',{key:book.key,className:'ap-pack-row ap-dshcard-row'},
        check(!leftBooks.has(book.key),book.name,()=>flipBook(book.key)),h('span',{className:'ap-dshcard-name',title:book.name},book.name),
        index===0&&books.length>1&&h('span',{className:'ap-pack-size'},(globalThis.__dshTavernT?.("common.0bc681d6") ?? "主书")))))),
    dsh&&releases.length>0&&group('releases',(globalThis.__dshTavernT?.("stageAssetPackCardUi.f37ecd8a") ?? "发布记录"),releases.length,(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.2a23e842", { p0: String(releases.length) }) : (String(releases.length)+' 条')),
      (globalThis.__dshTavernT?.("stageAssetPackCardUi.4beb7dd3") ?? "每次导出人物卡都会记一条，更新包要以其中一条为基线；清空后只能导出完整包。"),
      h(Button,{className:'ap-manage',disabled:!!work,onClick:()=>setAsking(true)},(globalThis.__dshTavernT?.("stageAssetPackCardUi.471a44a6") ?? "清空记录")),
      h(React.Fragment,null,
        h('ul',{className:'ap-dshcard-list ap-dshcard-releases','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.f37ecd8a") ?? "发布记录")},releases.map((r,index)=>h('li',{key:r.id,className:'ap-pack-row ap-dshcard-row'},
          h('span',{className:'ap-dshcard-name',title:dshCardReleaseName(r)},dshCardReleaseName(r)),
          index===0&&h('span',{className:'ap-pack-size'},(globalThis.__dshTavernT?.("assetPackVoiceUi.7e805a12") ?? "最新")),
          typeof r.size==='number'&&h('span',{className:'ap-pack-size'},stageBytesText(r.size))))))),
    (!dsh||!packs.length)&&!books.length&&h(EmptyState,{compact:true,text:dsh?(globalThis.__dshTavernT?.("stageAssetPackCardUi.f3cec7b9") ?? "这张卡没有素材包和世界书"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.0eab62e6") ?? "这张卡没有世界书")}),
    problem&&h(CatBand,{role:'alert'},problem));
  const verb=encrypt?(globalThis.__dshTavernT?.("stageAssetPackCardUi.6c17d84d") ?? "加密导出"):(globalThis.__dshTavernT?.("common.18889679") ?? "导出");
  // what the bar says: percent, the step (the pack being written), time used and, once it can be told, time left.
  const progress=work&&(()=>{
    const fraction=work.total>0?Math.min(1,work.done/work.total):0,now=Date.now(),spent=now-work.startedAt,inStage=now-work.stageAt;
    const left=fraction>0.02&&fraction<1?inStage/fraction*(1-fraction):null;
    const step=work.stage==='compress'?(work.pack?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.c43cdef6", { p0: work.pack }) : ('正在压缩「'+work.pack+'」')):(globalThis.__dshTavernT?.("stageAssetPackCardUi.dcaf4065") ?? "正在压缩素材")):work.stage==='save'?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.0da3557f", { p0: stageBytesText(work.done), p1: stageBytesText(work.total) }) : ('正在保存 '+stageBytesText(work.done)+' / '+stageBytesText(work.total))):work.stage==='encrypt'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.ed479ced") ?? "正在加密"):!work.total?(globalThis.__dshTavernT?.("common.572335f8") ?? "正在准备…"):work.pack?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.c80725c2", { p0: work.pack }) : ('正在打包「'+work.pack+'」')):(globalThis.__dshTavernT?.("stageAssetPackCardUi.a04d3121") ?? "正在打包卡片");
    return h('div',{className:'ap-dshcard-progress'},
      h('div',{className:'ap-cat-progress',role:'progressbar','aria-label':(globalThis.__dshTavernT?.("transfer.1baef607") ?? "导出进度"),'aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':Math.round(fraction*100)},h('span',{style:{width:fraction*100+'%'}})),
      h('p',{className:'ap-cat-job-meta',role:'status'},h('span',{className:'ap-dshcard-pct'},Math.floor(fraction*100)+'%'),h('span',{className:'ap-dshcard-step'},step),
        h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.d716abaf", { p0: dshCardClock(spent) }) : ('已用 '+dshCardClock(spent)))),left!==null&&h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.185d6824", { p0: dshCardClock(left) }) : ('约剩 '+dshCardClock(left))))));
  })();
  // re-render each second while working, so the clock moves between progress reports.
  const [,tick]=React.useState(0);
  React.useEffect(()=>{if(!work)return;const timer=setInterval(()=>tick(n=>n+1),1000);return()=>clearInterval(timer);},[!!work]);
  return h(CatSheet,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.d7a887d4") ?? "导出人物卡"),className:'ap-dshcard-sheet',onClose:close,initialFocus:'dialog',
      foot:h(React.Fragment,null,progress,saved&&h('p',{className:'ap-notice ap-dshcard-saved',role:'status'},h('span',null,saved.said)),
        saved&&!saved.cancelled?h(Button,{primary:true,onClick:close},(globalThis.__dshTavernT?.("common.33246f6a") ?? "完成")):work?h(Button,{onClick:stop},(globalThis.__dshTavernT?.("stageAssetPackCardUi.56afa043") ?? "取消导出")):h(React.Fragment,null,h(Button,{onClick:close},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
          h(Button,{primary:true,disabled:!value||encrypt&&!password,onClick:run},verb)))},
    options,body,
    asking&&h(ConfirmDialog,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8d32439f") ?? "清理发布记录"),danger:true,confirmLabel:(globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空"),
      body:(globalThis.__dshTavernT?.("stageAssetPackCardUi.1fe940a2") ?? "清空发布记录以后，无法以更旧版本为基准导出增量更新版。导出任务卡时仅支持完整版导出，可能导致卡的体积过大，确定要这么做吗？"),
      onConfirm:clearReleases,onClose:()=>setAsking(false)}));
}
// Legacy widget entries remain asset/export data, not registry mod switches.
function stageWidgetOnlyPack(pack) {
  // a list row answers from its counts (asset kinds plus figures).
  if(pack?.counts){const kinds=Object.keys(pack.counts).filter(kind=>pack.counts[kind]>0);return kinds.length>0&&kinds.every(kind=>kind==='widgets');}
  const manifest=pack?.manifest,assets=manifest?.assets||[];
  return !!manifest&&!(manifest.figures||[]).length&&assets.length>0&&assets.every(asset=>asset.kind==='widgets');
}
function stageWidgetRows(ctx) {
  const global=ctx.binding?.globalEnabledPackIds||[],bound=ctx.ext.assetBindings.boundPackIds,gate=ctx.ext.stage?.widgets===true;
  // the rows holding 模组 are read in full (stageDetailRows); list order is kept.
  return ctx.packs.filter(row=>!row.error&&row.manifest&&packCount(row,'widgets')>0).map(row=>ctx.writer.pack(row.manifest.id)).filter(Boolean).flatMap(pack=>{
    const packId=pack.manifest.id,packState=global.includes(packId)?'global':bound.includes(packId)?'card':'off';
    return pack.manifest.assets.filter(asset=>asset.kind==='widgets'&&pack.widgets?.[asset.id]).map(asset=>({key:packId+'/'+asset.id,packId,pack,asset,packState,
      state:gate&&asset.enabled!==false?packState:'off'}));
  });
}
// The pack modal opened from 舞台设置: card scope (three states), confirmations above it, characters link back.
function StagePackModal({ctx,packId,kind,figureId,tab,onClose}) {
  const scope=usePackScope({binding:ctx.binding,ctx,packs:ctx.packs});
  return h(PackModal,{binding:ctx.binding,packId,initial:{kind,figureId,tab},scope,packs:ctx.packs,ctx,onPacksChanged:()=>ctx.writer.reload(),onOpenPack:(id,k,item)=>ctx.openPack(id,k,item),
    onClose:changed=>{onClose();if(changed)ctx.writer.reload();}});
}
// the card figure grid edits library lamps, never cast bindings.
// figures from 全局 packs are listed before those from 本卡 packs.
function stageFigureRows(ctx) {
  const global=ctx.binding.globalEnabledPackIds||[],ids=globalFirst([...new Set([...(ctx.ext?.assetBindings.boundPackIds||[]),...global])],global);
  return ids.flatMap(packId=>{const pack=ctx.writer.pack(packId);return (pack?.manifest.figures||[]).map(figureId=>({ref:{packId,figureId},pack,figure:pack.figures[figureId],sprites:pack.sprites}));});
}
function stageFigure(ctx,key) {
  return stageFigureRows(ctx).find(row=>key&&typeof key==='object'?row.ref.packId===key.packId&&row.ref.figureId===key.figureId:row.ref.packId+'/'+row.ref.figureId===key)||{};
}
function StageAvatar({ctx,alias,className='ap-avatar'}) {
  const info=stageFigure(ctx,alias),figure=info.figure;
  return h(FigureCastFace,{binding:ctx.binding,packId:info.ref?.packId,pack:info.pack,figure,sprites:info.sprites,avatar:figure&&figureAvatar(figure,info.sprites),label:figure?.name||'',className,frame:'face'});
}
// the old 「人物」 section (lamps, ＋ new figure) is gone — figures are 素材
// and are edited in the 素材库 (a 素材包 row › its 人物, with their lamps and ＋); a card's characters are set up in 设置向导 › 配角色.
// 「人物 N」 is back as a quick entry only — one compact row of the enabled
// figures of the packs this card uses (全局 first), avatar + name; a click opens that figure in the pack window (人物 › it,
// 编辑 / 生图). No lamps, no ＋, no (?): it writes nothing. A figure's pack read in full is still on its way → the spinner.
// the row ends in the dashed ＋ (the 触发词 ＋'s look) that opens the 新人物
// page (asset-pack-setup-ui.js NewFigurePage, the same page as 设置向导 › 自定义角色's ＋); with no figure yet only the ＋.
function StageCastEntry({ctx}) {
  const global=ctx.binding.globalEnabledPackIds||[],installed=new Set(ctx.packs.filter(p=>!p.error&&p.manifest).map(p=>p.manifest.id));
  const waiting=[...new Set([...ctx.ext.assetBindings.boundPackIds,...global])].some(id=>installed.has(id)&&!ctx.writer.pack(id)&&packCount(ctx.packs.find(p=>p.manifest?.id===id),'figures')>0);
  const rows=stageFigureRows(ctx).filter(row=>row.figure?.enabled),add=ctx.openNewFigure;
  return h(StageSection,{title:(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),meta:waiting||!rows.length?undefined:rows.length,className:'ap-cast-entry'},
    waiting&&!rows.length?h(Loading,{lead:true,count:4}):!rows.length&&!add?h(EmptyState,{noun:(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),icon:h(Glyph,{name:'figures'})}):
    h('ul',{className:'ap-cast-strip','aria-label':(globalThis.__dshTavernT?.("common.b755b683") ?? "人物")},rows.map(({ref,pack,figure,sprites})=>h('li',{key:ref.packId+'/'+ref.figureId},
      h('button',{type:'button',className:'ap-cast-pill',title:figure.name,onClick:()=>ctx.openPack(ref.packId,'figures',ref.figureId)},
        h(FigureCastFace,{binding:ctx.binding,packId:ref.packId,pack,figure,sprites,avatar:figureAvatar(figure,sprites),label:'',className:'ap-avatar is-mini',frame:'face'}),
        h('span',{className:'ap-cast-pill-name'},figure.name)))),
      add&&h('li',{key:'@add',className:'ap-cast-strip-add'},h(CatAddTile,{label:(globalThis.__dshTavernT?.("assetPackOpeningUi.0adc154b") ?? "添加人物"),onClick:add}))));
}
// The card's 绿灯 packs: installed packs bound to this card that are not globally enabled (全局 wins, like the pack state tag).
function stageGreenPackIds(ctx) {
  const global=ctx.binding.globalEnabledPackIds||[];
  return ctx.ext.assetBindings.boundPackIds.filter(id=>!global.includes(id)&&ctx.writer.pack(id)?.manifest);
}

// 演出风格 are pack entries (kind `directions`) — the
// old style library, its JSON box and the card's stage.directionStyle are gone. The 启用 entries of a 蓝灯 (全局) pack are
// the player's, those of a pack lit only green for this card are the card author's; the 提示词 row shows them as sent.
// Its pencil opens the 素材库 at 演出风格: the used packs that hold styles (全局 first); with none, the card's 绿灯 pack (the same
// rule as ＋人物: one opens, several ask, none → a pack named after the card is created and lit green for it), where the
// pack window starts a new style.
function stageStyleTargets(ctx) {
  const global=ctx.binding.globalEnabledPackIds||[],used=stageKindPacks(ctx,'directions');
  if(used.length)return used.map(pack=>({packId:pack.manifest.id,name:pack.manifest.name,mode:global.includes(pack.manifest.id)?'constant':'keyword'}));
  return stageGreenPackIds(ctx).map(id=>({packId:id,name:ctx.writer.pack(id).manifest.name,mode:'keyword'}));
}
async function stageStylePack(ctx) {
  const name=String(ctx.cardName||'').trim();
  if(!name)throw new Error((globalThis.__dshTavernT?.("stageAssetPackCardUi.5ce05cbe") ?? "人物卡没有名字，无法新建本卡素材包"));
  const made=await ctx.binding.service.createPack({name,expectedRevision:null}),packId=made.snapshot.manifest.id;
  await ctx.writer.write(current=>({assetBindings:{...current.assetBindings,boundPackIds:current.assetBindings.boundPackIds.includes(packId)?current.assetBindings.boundPackIds:[...current.assetBindings.boundPackIds,packId]}}));
  return packId;
}
function StageStyleEdit({ctx,onError}) {
  const [busy,setBusy]=React.useState(false),targets=stageStyleTargets(ctx),label=(globalThis.__dshTavernT?.("stageAssetPackCardUi.db70915c") ?? "编辑演出风格");
  const go=packId=>ctx.openPack(packId,'directions');
  async function create(){if(busy)return;setBusy(true);onError?.('');try{go(await stageStylePack(ctx));}catch(e){onError?.(errorText(e));}finally{setBusy(false);}}
  if(targets.length>1)return h(Popover,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.9879c70b") ?? "在哪个素材包里编辑演出风格"),className:'ap-style-edit-anchor',
    trigger:({toggle,open})=>h(IconButton,{icon:'edit',label,'aria-haspopup':'menu','aria-expanded':open,onClick:toggle}),
    content:close=>targets.map(target=>h('button',{key:target.packId,type:'button',role:'menuitem',className:'ap-menu-item ap-lamp-opt ap-cast-add-pack','data-mode':target.mode,title:target.name,onClick:()=>{close();go(target.packId);}},
      h('span',{className:'ap-lamp-dot','aria-hidden':true}),h('span',{className:'ap-lamp-opt-name'},target.name||(globalThis.__dshTavernT?.("assetPackSetupUi.d2d271f5") ?? "未命名素材包"))))});
  return h(IconButton,{icon:'edit',label,disabled:busy,'aria-busy':busy||undefined,onClick:()=>targets.length?go(targets[0].packId):create()});
}
// the one 读音词典 — global, in the 配音 page (dsh-tavern-tts places
// it through the `ttsReadingsEditor` service and hands over its control RPC `call`). There is no per-card dictionary.
// Named presets, one active for every card: a preset menu with its ⋯ (新建 / 重命名 / 复制 / 导出 / 导入 / 删除…), the search
// box, the 写法 → 读音 rows and a dashed ＋ (InlineAdd). The list is windowed (fixed 36px rows, only the visible ones
// mount), a row edits in its own InlineField and saves alone (editReading: one row under the preset's revision), so a
// keystroke never re-renders or re-sends the list. Each entry's language shows as a small tag that is also its menu.
// One entry may hold several 写法 for one 读音, separated by , ， or 、 (dsh-tavern-tts splits them once, on entry). A new entry
// is scrolled into view and highlighted; the add line has its own 添加 button for touch screens; 合并同读音 (⋯) folds
// entries with the same reading into one after showing the count.
const READING_WARNINGS={LATIN_ASSUMED_EN:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e39f0d5f") ?? "已按英语处理；拼音或日语罗马字可修改语言"),AMBIGUOUS_READING:(globalThis.__dshTavernT?.("stageAssetPackCardUi.55fa09dc") ?? "自动识别可能不准确，可修改语言")};
const READING_ERRORS={REVISION_CONFLICT:(globalThis.__dshTavernT?.("stageAssetPackCardUi.1816600f") ?? "内容已在别处修改，已重新载入"),DUPLICATE_READING_FORM:(globalThis.__dshTavernT?.("stageAssetPackCardUi.fd94f77b") ?? "这个写法已经有读音了"),INVALID_READINGS:(globalThis.__dshTavernT?.("stageAssetPackCardUi.00162a3a") ?? "写法或读音无效"),
  DUPLICATE_PRESET_NAME:(globalThis.__dshTavernT?.("stageAssetPackCardUi.88783625") ?? "已有同名预设"),INVALID_PRESET_NAME:(globalThis.__dshTavernT?.("stageAssetPackCardUi.174bac1a") ?? "预设名称无效"),LAST_PRESET:(globalThis.__dshTavernT?.("stageAssetPackCardUi.909a7792") ?? "至少保留一个预设"),PRESET_LIMIT:(globalThis.__dshTavernT?.("stageAssetPackCardUi.5fdfe35d") ?? "预设数量已达上限"),PRESET_NOT_FOUND:(globalThis.__dshTavernT?.("stageAssetPackCardUi.231dfd26") ?? "预设不存在，已重新载入"),UNKNOWN_FIELD:(globalThis.__dshTavernT?.("stageAssetPackCardUi.52b1fb18") ?? "不是有效的读音预设文件"),
  BODY_TOO_LARGE:(globalThis.__dshTavernT?.("stageAssetPackCardUi.dc17e7bb") ?? "文件太大，无法导入"),REQUEST_FAILED:(globalThis.__dshTavernT?.("modLibrary.51d3cb57") ?? "操作失败，请重试")};
const READING_ROW=36, READING_VIEW=12, READING_OVERSCAN=8;
const readingLanguageName=id=>VOICE_LANGUAGES.find(([k])=>k===id)?.[1]||id||(globalThis.__dshTavernT?.("common.4afad877") ?? "自动");
function readingWarning(entry) { return entry.languageOverride||!entry.warnings?.length?'':READING_WARNINGS[entry.warnings[0]]||READING_WARNINGS.AMBIGUOUS_READING; }
const readingForms=entry=>entry.forms.join('，');
// Input entries only: dsh-tavern-tts re-derives language / inferredLanguage / warnings from forms, reading and the override.
const readingInput=e=>({forms:e.forms,reading:e.reading,...(e.languageOverride?{languageOverride:e.languageOverride}:{})});
const readingErrorText=e=>e instanceof SyntaxError?(globalThis.__dshTavernT?.("stageAssetPackCardUi.52b1fb18") ?? "不是有效的读音预设文件"):READING_ERRORS[e?.code||e?.message]||errorText(e);
// Rows keep their React identity while the list around them changes (entries are replaced, never mutated).
const readingKeys=new WeakMap();let readingKeySeq=0;
const readingKey=entry=>{let key=readingKeys.get(entry);if(!key){key='r'+(++readingKeySeq);readingKeys.set(entry,key);}return key;};
function ReadingLanguage({entry,label,onPick}) {
  const value=entry.languageOverride||'',warn=readingWarning(entry);
  return h(Popover,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.eebdede9") ?? "读音语言"),className:'ap-reading-lang-anchor',
    trigger:({toggle,open})=>h('button',{type:'button',className:'ap-reading-lang'+(warn?' is-warn':'')+(value?' is-chosen':''),'aria-expanded':open,
      'aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.8bb16b2c", { p0: label, p1: readingLanguageName(entry.language), p2: warn?'，'+warn:'' }) : (label+'的语言：'+readingLanguageName(entry.language)+(warn?'，'+warn:''))),title:warn?'⚠ '+warn:undefined,onClick:toggle},
      warn&&h('span',{className:'ap-reading-warn','aria-hidden':true},'⚠'),h('span',null,readingLanguageName(entry.language))),
    content:close=>[['',(globalThis.__dshTavernT ? globalThis.__dshTavernT("modConfigUi.c09137f6", { p0: readingLanguageName(entry.inferredLanguage) }) : ('自动（'+readingLanguageName(entry.inferredLanguage)+'）'))],...VOICE_LANGUAGES].map(([id,name])=>
      h('button',{key:id||'auto',type:'button',role:'menuitemradio','aria-checked':value===id,className:'ap-menu-item',onClick:()=>{close();if(value!==id)onPick(id||null);}},
        h('span',null,name),value===id&&h('span',{className:'ap-state-check'},h(Glyph,{name:'check'}))))});
}
// One line: 写法 → 读音 · language tag · ✕. Memoized on the entry object, so an edit elsewhere re-renders nothing here.
// A field commits on Enter or blur; while one is being edited the ✕ gives way to a ✓ that commits it (a phone has no
// Enter key to rely on). The ✓ keeps the focus on press, then blurs the field, which commits through the same path.
// `flash` marks the entry just added (a short highlight once it has been scrolled into view).
const readingConfirm=e=>{const field=e.currentTarget.closest('.ap-readings-row')?.querySelector('input:focus');field?.blur?.();};
const keepFocus=e=>e.preventDefault();
function ReadingRowView({entry,position,flash,onSave,onRemove}) {
  const forms=readingForms(entry);
  const cell=(label,value,field,cls)=>h(InlineField,{kind:'text',label,hideLabel:true,value,title:value,className:'ap-reading-field'+cls,
    validate:v=>v?'':field==='forms'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.8ae3cc5b") ?? "请填写写法"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.40d22d8d") ?? "请填写读音"),onCommit:text=>onSave(entry,{...readingInput(entry),[field]:text})});
  return h('div',{className:'ap-readings-row'+(flash?' is-flash':''),role:'row','aria-rowindex':position+1,style:{transform:'translateY('+position*READING_ROW+'px)'}},
    cell((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.b19d41ca", { p0: forms }) : ('写法 '+forms)),forms,'forms',' is-form'),
    h('span',{className:'ap-reading-arrow','aria-hidden':true},'→'),
    cell((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.0f98d031", { p0: forms }) : ('读音 '+forms)),entry.reading,'reading',''),
    h(ReadingLanguage,{entry,label:forms,onPick:id=>{const next=readingInput(entry);if(id)next.languageOverride=id;else delete next.languageOverride;onSave(entry,next);}}),
    h(Button,{className:'ap-icon-button ap-reading-confirm','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.27be0607", { p0: forms }) : ('确认修改 '+forms)),title:(globalThis.__dshTavernT?.("common.b56d9ac6") ?? "确认"),onPointerDown:keepFocus,onMouseDown:keepFocus,onClick:readingConfirm},h(Glyph,{name:'check'})),
    h(Button,{className:'ap-icon-button ap-reading-remove','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.2703701f", { p0: forms }) : ('删除读音 '+forms)),title:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),onClick:()=>onRemove(entry)},'✕'));
}
const ReadingRow=typeof React.memo==='function'?React.memo(ReadingRowView):ReadingRowView;
// The window: a fixed-height scroller (12 rows) once the list is longer; only the rows in view (+ overscan) mount.
// `reveal` (an entry just added) scrolls the window to its row once it is among the rows (a search that hid it is
// cleared first), then brings the row itself into the page's view.
function ReadingList({entries,rows,onSave,onRemove,resetKey,reveal}) {
  const [top,setTop]=React.useState(0),box=React.useRef(null),frame=React.useRef(0),revealed=React.useRef(null),inView=React.useRef(null);
  React.useEffect(()=>{setTop(0);if(box.current)box.current.scrollTop=0;},[resetKey]);
  React.useEffect(()=>{
    const node=box.current;if(!reveal||revealed.current===reveal||!node)return;
    const n=rows.indexOf(entries.indexOf(reveal));if(n<0)return;
    revealed.current=reveal;
    if(rows.length>READING_VIEW){const at=n*READING_ROW,view=READING_VIEW*READING_ROW;
      const next=at<node.scrollTop?at:at+READING_ROW>node.scrollTop+view?at+READING_ROW-view:node.scrollTop;node.scrollTop=next;setTop(next);}
  },[reveal,rows,entries]);
  React.useEffect(()=>{
    if(!reveal||revealed.current!==reveal||inView.current===reveal)return;
    const row=box.current?.querySelector?.('.ap-readings-row.is-flash');if(!row)return;
    inView.current=reveal;row.scrollIntoView?.({block:'nearest'});
  },[reveal,top]);
  const raf=typeof requestAnimationFrame==='function'?requestAnimationFrame:fn=>setTimeout(fn,16),caf=typeof cancelAnimationFrame==='function'?cancelAnimationFrame:clearTimeout;
  React.useEffect(()=>()=>caf(frame.current),[]);
  const windowed=rows.length>READING_VIEW;
  const first=windowed?Math.max(0,Math.floor(top/READING_ROW)-READING_OVERSCAN):0;
  const last=windowed?Math.min(rows.length,Math.ceil(top/READING_ROW)+READING_VIEW+READING_OVERSCAN):rows.length;
  const onScroll=e=>{const value=e.currentTarget.scrollTop;caf(frame.current);frame.current=raf(()=>setTop(value));};
  const shown=[];for(let n=first;n<last;n++){const entry=entries[rows[n]];shown.push(h(ReadingRow,{key:readingKey(entry),entry,position:n,flash:entry===reveal,onSave,onRemove}));}
  return h('div',{ref:box,className:'ap-readings'+(windowed?' is-windowed':''),role:'table','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.8cf7de9b") ?? "读音"),'aria-rowcount':rows.length,onScroll:windowed?onScroll:undefined,
    style:{height:(windowed?READING_VIEW:rows.length)*READING_ROW+'px'}},
    h('div',{className:'ap-readings-track',role:'rowgroup',style:{height:rows.length*READING_ROW+'px'}},shown));
}
// The control RPC `call(method,args)` (dsh-tavern-tts): readingPresets, readingPreset, editReading, create / rename / delete /
// setActive / export / importReadingPreset.
// one 「发音字典」 on the 配音 page — the reading
// presets' 写法 → 读音 rows and nothing else (the separate 「字母词」 list and its built-in readings are gone; a user adds a
// reading here instead).
function ReadingsEditor({call}) {
  return h(ReadingPresetsEditor,{call});
}
function ReadingPresetsEditor({call}) {
  const [list,setList]=React.useState(null),[preset,setPreset]=React.useState(null),[loadError,setLoadError]=React.useState('');
  const [error,setError]=React.useState(''),[saving,setSaving]=React.useState(''),[query,setQuery]=React.useState('');
  const [naming,setNaming]=React.useState(null),[confirm,setConfirm]=React.useState(false),[busy,setBusy]=React.useState(false);
  const [adding,setAdding]=React.useState(false),[draft,setDraft]=React.useState({forms:'',reading:''});
  // reveal: the entry just added (scrolled to, highlighted for a moment); note: a short line under the list (已删除 … 撤销,
  // nothing to merge); merging: the 合并同读音 count waiting for its confirm.
  const [reveal,setReveal]=React.useState(null),[note,setNote]=React.useState(null),[merging,setMerging]=React.useState(null);
  React.useEffect(()=>{if(!reveal)return;const timer=setTimeout(()=>{if(live.current)setReveal(null);},2400);return()=>clearTimeout(timer);},[reveal]);
  const current=React.useRef(null),queue=React.useRef(Promise.resolve()),formsRef=React.useRef(null),readingRef=React.useRef(null),picker=React.useRef(null),live=React.useRef(true);
  React.useEffect(()=>()=>{live.current=false;},[]);
  const show=next=>{current.current=next;if(live.current)setPreset(next);};
  // Writes run one after another, each on the newest revision (a row commits while the previous save is in flight).
  const run=task=>{const next=queue.current.then(task,task);queue.current=next.catch(()=>{});return next;};
  const load=async()=>{
    // Both requests leave together (the active preset needs no id), so the large one is not queued behind the page's
    // first render; if the active preset changed in between, read it once more.
    let [summary,value]=await Promise.all([call('readingPresets'),call('readingPreset',{})]);
    if(value.id!==summary.active)value=await call('readingPreset',{id:summary.active});
    if(!live.current)return;setList(summary);show(value);setLoadError('');
  };
  React.useEffect(()=>{load().catch(e=>{if(live.current)setLoadError(readingErrorText(e));});},[call]);
  const fail=async e=>{if(!live.current)return;setSaving('');
    if(['REVISION_CONFLICT','PRESET_NOT_FOUND'].includes(e?.code||e?.message))await load().catch(()=>{});
    if(live.current)setError(readingErrorText(e));};
  const edit=(op,target,input)=>run(async()=>{
    const p=current.current,index=op==='add'?undefined:p.entries.indexOf(target);
    if(op!=='add'&&index<0)return false;
    setSaving('saving');
    try{
      const r=await call('editReading',{id:p.id,expectedRevision:p.revision,op,index,...(input?{entry:input}:{})});
      const entries=p.entries.slice();
      if(op==='add')entries.push(r.entry);else if(op==='set')entries[index]=r.entry;else entries.splice(index,1);
      show({...p,revision:r.revision,entries});
      if(live.current){setList(l=>l&&{...l,presets:l.presets.map(x=>x.id===p.id?{...x,count:entries.length,revision:r.revision}:x)});setSaving('saved');setError('');setNote(null);}
      return op==='add'?r.entry:true;
    }catch(e){await fail(e);return false;}
  });
  // A deleted entry can be put back from the line under the list (added again at the end).
  const restore=async entry=>{const added=await edit('add',null,readingInput(entry));if(added&&live.current)setReveal(added);};
  // Stable row callbacks (the rows are memoized on their entry): created once, they only read refs.
  const rowActions=React.useRef(null);
  if(!rowActions.current)rowActions.current={onSave:(entry,input)=>{edit('set',entry,input);},
    onRemove:async entry=>{if(await edit('remove',entry)&&live.current)setNote({text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.e6cdeb59", { p0: readingForms(entry) }) : ('已删除「'+readingForms(entry)+'」')),action:(globalThis.__dshTavernT?.("common.9fcefd8d") ?? "撤销"),onAction:()=>restore(entry)});}};
  const {onSave,onRemove}=rowActions.current;
  // Preset operations answer with the new summary; the editor then shows the (possibly new) active preset.
  const presetOp=(method,args)=>run(async()=>{
    setBusy(true);setError('');
    try{const summary=await call(method,args),value=await call('readingPreset',{id:summary.active});if(live.current){setList(summary);show(value);setQuery('');setNote(null);}return true;}
    catch(e){await fail(e);return false;}finally{if(live.current)setBusy(false);}
  });
  const askRemove=()=>{const p=current.current;askDelete(setConfirm,'reading-preset',{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.76bde91a") ?? "删除预设"),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.e8164db5", { p0: p.name, p1: p.entries.length }) : ('删除「'+p.name+'」及其 '+p.entries.length+' 条读音？')),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},
    async()=>{if(!await presetOp('deleteReadingPreset',{id:p.id}))throw new Error((globalThis.__dshTavernT?.("imageCardGallery.72250c59") ?? "删除失败"));},()=>{});};
  async function exportPreset(){
    try{const doc=await call('exportReadingPreset',{id:current.current.id});
      const url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)+'\n'],{type:'application/json'})),a=document.createElement('a');
      a.href=url;a.download=(doc.name||(globalThis.__dshTavernT?.("stageAssetPackCardUi.8cf7de9b") ?? "读音"))+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);setError('');}
    catch(e){setError(readingErrorText(e));}
  }
  async function importFile(file){
    let document;try{document=JSON.parse(await file.text());}catch(e){setError(readingErrorText(e));return;}
    await presetOp('importReadingPreset',{document});
  }
  async function addDraft(){
    const forms=draft.forms.trim(),reading=draft.reading.trim();
    if(!forms){formsRef.current?.focus?.();return false;}
    if(!reading){readingRef.current?.focus?.();return false;}
    const added=await edit('add',null,{forms,reading});
    if(added&&live.current){
      setDraft({forms:'',reading:''});formsRef.current?.focus?.();setReveal(added);
      // a search that would hide the new entry is cleared, so the list can show it.
      const term=query.trim().toLowerCase();if(term&&!(added.forms.join('\n')+'\n'+added.reading).toLowerCase().includes(term))setQuery('');
    }
    return false;
  }
  // 合并同读音: entries with the same reading and language become one entry with all their 写法. The count comes first
  // (dryRun); the merge itself runs only after the confirm, under the revision that was counted.
  async function countMerge(){
    const p=current.current;
    try{const r=await call('mergeReadings',{id:p.id,expectedRevision:p.revision,dryRun:true});if(!live.current)return;
      if(r.removed)setMerging({...r,before:p.entries.length});else setNote({text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.1f90f0a4") ?? "没有读音相同的条目")});setError('');}
    catch(e){await fail(e);}
  }
  const runMerge=()=>run(async()=>{
    const p=current.current,r=await call('mergeReadings',{id:p.id,expectedRevision:merging.revision,dryRun:false}),value=await call('readingPreset',{id:p.id});
    if(!live.current)return;show(value);setList(l=>l&&{...l,presets:l.presets.map(x=>x.id===p.id?{...x,count:r.count,revision:r.revision}:x)});
    setNote({text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.88ac7298", { p0: r.count }) : ('已合并为 '+r.count+' 条'))});setError('');
  });
  const entries=preset?.entries;
  // Search: one lower-cased line per entry, rebuilt only when the entries array changes; the filtered row list only when
  // the entries or the (deferred) term change.
  const term=(React.useDeferredValue||(v=>v))(query).trim().toLowerCase(),memo=React.useRef({});
  if(!memo.current.haystack||memo.current.entries!==entries){memo.current={entries,haystack:entries?entries.map(e=>(e.forms.join('\n')+'\n'+e.reading).toLowerCase()):[]};}
  if(memo.current.rowsFor!==memo.current.haystack||memo.current.term!==term){const haystack=memo.current.haystack,out=[];for(let i=0;i<haystack.length;i++)if(!term||haystack[i].includes(term))out.push(i);Object.assign(memo.current,{rowsFor:haystack,term,rows:out});}
  const rows=memo.current.rows;
  const save=h('span',{className:'ap-save-state',role:'status','data-state':saving},saving==='saving'?(globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…"):saving==='saved'?(globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"):'');
  let body;
  if(loadError)body=h(ErrorBox,{error:loadError,reload:()=>{setLoadError('');load().catch(e=>setLoadError(readingErrorText(e)));}});
  else if(!preset||!list)body=h(Loading);
  else {
    const only=list.presets.length<=1;
    const menu=h(Popover,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a0d140bb") ?? "读音预设操作"),className:'fork-readings-more',
      trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.555d475d") ?? "预设操作"),'aria-haspopup':'menu','aria-expanded':open,disabled:busy,onClick:toggle}),
      content:close=>[
        h(MenuItem,{key:'new',onClick:()=>{close();setNaming({mode:'create',value:''});}},(globalThis.__dshTavernT?.("common.0cda8d1c") ?? "新建")),
        h(MenuItem,{key:'rename',onClick:()=>{close();setNaming({mode:'rename',value:preset.name});}},(globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")),
        h(MenuItem,{key:'copy',onClick:()=>{close();presetOp('createReadingPreset',{name:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.dff07ba5", { p0: preset.name }) : (preset.name+' 副本')),from:preset.id});}},(globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制")),
        h(MenuItem,{key:'export',onClick:()=>{close();exportPreset();}},(globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
        h(MenuItem,{key:'import',onClick:()=>{close();picker.current?.click?.();}},(globalThis.__dshTavernT?.("common.60e2bcad") ?? "导入")),
        h(MenuItem,{key:'merge',disabled:entries.length<2,onClick:()=>{close();countMerge();}},(globalThis.__dshTavernT?.("stageAssetPackCardUi.018dfea7") ?? "合并同读音…")),
        h(MenuItem,{key:'delete',danger:true,disabled:only,title:only?(globalThis.__dshTavernT?.("stageAssetPackCardUi.909a7792") ?? "至少保留一个预设"):undefined,onClick:()=>{close();askRemove();}},(globalThis.__dshTavernT?.("common.fd45f58a") ?? "删除…"))]});
    const head=naming?h(InlineAdd,{open:true,className:'fork-readings-name',label:naming.mode==='create'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.3d914bed") ?? "新预设名称"):(globalThis.__dshTavernT?.("imagePromptWorkspace.a32b088c") ?? "预设名称"),placeholder:(globalThis.__dshTavernT?.("imagePromptWorkspace.a32b088c") ?? "预设名称"),maxLength:40,busy,
        value:naming.value,onChange:value=>setNaming(n=>n&&{...n,value}),onCancel:()=>setNaming(null),
        onConfirm:async name=>{const ok=naming.mode==='create'?await presetOp('createReadingPreset',{name}):name===preset.name||await presetOp('renameReadingPreset',{id:preset.id,name});if(ok&&live.current)setNaming(null);return ok;}})
      :h(InlineField,{kind:'menu',label:(globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设"),value:list.active,disabled:busy,className:'fork-readings-preset',
        options:list.presets.map(p=>({value:p.id,label:p.name})),onCommit:id=>presetOp('setActiveReadingPreset',{id})});
    body=h(React.Fragment,null,
      h('div',{className:'fork-readings-bar'},head,!naming&&menu,
        h('input',{ref:picker,type:'file',accept:'.json,application/json',hidden:true,tabIndex:-1,'aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.78ac9334") ?? "导入读音预设"),onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)importFile(file);}})),
      (entries.length>8||query)&&h(PackSearchBox,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.5ebf1592") ?? "搜索读音"),placeholder:(globalThis.__dshTavernT?.("stageAssetPackCardUi.5939482e") ?? "搜索写法或读音"),value:query,onChange:setQuery,className:'fork-readings-search'}),
      entries.length?rows.length?h(ReadingList,{entries,rows,onSave,onRemove,reveal,resetKey:preset.id+'\n'+term}):h(EmptyState,{noun:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8cf7de9b") ?? "读音"),query,onClear:()=>setQuery('')})
        :h(EmptyState,{noun:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8cf7de9b") ?? "读音")}),
      h(InlineAdd,{open:adding,onOpen:()=>setAdding(true),onCancel:()=>{setAdding(false);setDraft({forms:'',reading:''});},
          className:'ap-readings-row is-new',tileClassName:'fork-readings-add',inputClassName:'fork-inline-add-input fork-readings-input',inputRef:formsRef,
          label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.6adc2564") ?? "新写法"),addLabel:(globalThis.__dshTavernT?.("stageAssetPackCardUi.835bb815") ?? "添加读音"),placeholder:(globalThis.__dshTavernT?.("stageAssetPackCardUi.4e010a33") ?? "写法，多个用逗号分开"),value:draft.forms,onChange:forms=>setDraft(d=>({...d,forms})),
          onConfirm:()=>{if(draft.reading.trim())return addDraft();readingRef.current?.focus?.();return false;}},
        h('span',{className:'ap-reading-arrow','aria-hidden':true},'→'),
        h(InlineAdd,{open:true,bare:true,inputRef:readingRef,inputClassName:'fork-inline-add-input fork-readings-input',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.64cf9edd") ?? "新读音"),placeholder:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8cf7de9b") ?? "读音"),value:draft.reading,
          onChange:reading=>setDraft(d=>({...d,reading})),onConfirm:addDraft,onCancel:()=>{setAdding(false);setDraft({forms:'',reading:''});}}),
        // Enter adds from either box; the buttons are the same for a touch screen.
        h(Button,{primary:true,className:'ap-reading-add-confirm',disabled:saving==='saving'||undefined,onClick:addDraft},(globalThis.__dshTavernT?.("common.94191ce2") ?? "添加")),
        h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("common.5e115ca3") ?? "取消添加"),className:'ap-reading-add-cancel',onClick:()=>{setAdding(false);setDraft({forms:'',reading:''});}})),
      note&&h('p',{className:'ap-reading-note',role:'status'},h('span',null,note.text),note.action&&h(Button,{className:'ap-hint-chip',onClick:()=>{setNote(null);note.onAction();}},note.action)),
      error&&h('p',{className:'ap-field-error',role:'alert'},error));
  }
  return h('div',{className:'ap-ui fork-readings'},
    h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b0489a1e") ?? "发音字典"),meta:entries?entries.length:undefined,foldKey:'tts-readings',action:save,
      help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.2256d165") ?? "配音前把写法换成读音，所有人物卡通用；同一时间一个预设生效。写法可写几种，用逗号或顿号分开。")},body),
    merging&&preset&&h(ConfirmDialog,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.cac80ab5") ?? "合并同读音"),confirmLabel:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e5badf90") ?? "合并"),
      body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.24619664", { p0: merging.groups, p1: merging.before, p2: merging.before-merging.removed }) : (merging.groups+' 组读音相同的条目各合并为一条，写法用逗号分开（'+merging.before+' → '+(merging.before-merging.removed)+' 条）。')),
      onConfirm:async()=>{try{await runMerge();}catch(e){await fail(e);throw e;}},onClose:()=>setMerging(null)}),
    confirm&&preset&&h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(false)}));
}
// the card export helpers of 「素材包」 — a pack's size,
// and the image packs a chosen pack's 模组 need but that stay behind. A 全局 pack that goes with the card is bound to
// the exported card (the asset library's bundle export), so it works on another machine.
// a list row carries the total of its file sizes (`bytes`); a full snapshot sums its files.
function stagePackBytes(pack) {
  if(Number.isFinite(pack?.bytes))return pack.bytes>0?pack.bytes:null;
  const files=pack?.manifest?.files;
  return Array.isArray(files)&&files.length?files.reduce((sum,file)=>sum+(Number.isFinite(file?.size)?file.size:0),0):null;
}
function stageBytesText(n) {
  if(!Number.isFinite(n)||n<0)return '';
  if(n<1024*1024)return Math.max(1,Math.round(n/1024))+' KB';
  const mb=n/1024/1024;return mb<1024?mb.toFixed(1)+' MB':(mb/1024).toFixed(1)+' GB';
}
// 「提示词」 — the one advanced place for prompts. It lists each stage in order and
// exactly what this plugin adds there, verbatim, with where it comes from (全局 / 本卡 / the pack by name / 本轮) and a local token estimate:
// 1. 正文模型 — the dialogue-format worldbook entries the host syncs (getDialogueBubbles `injection`): 对白格式 (global,
//    编辑 / 恢复默认; it carries the 双语 rules only while a figure's voice language differs from the text language),
//    then each figure's emotion entry (its figure owns it), then any other bubble entry the bound worldbooks still hold
//    (one another card left behind is sent as well: 「旧条目」);
// 2. 导演模型 — (prompt view complete) every byte of the real request (previewStageDirectorPrompt system,
//    messages, tools), cut into rows by kind and listed in the order they are sent: 职责与协议, 导演指令 (the command
//    guidance and frozen command schemas), 演出风格, 素材清单, 剧情, 演出指引, 临时要求, 工具定义, and
//    拼接与封装 last (the joins between the parts and the message envelope). The row bytes add up to the request.
// The host supplies `prompts`: usePrompts() → {story:{parts,custom,entries,userName}|null, director:{loading,error,result},
// refresh}, dialogueEditor(onBack) → the body of 舞台设置 › 对话气泡. No internal keys reach the page.
// the 演出规则 row is now 演出风格 (style.* sections).
// what each mod adds sits in its own row 模组, every block named by its mod
// (the registered display name the preview carries) and what it is.
const DIRECTOR_PROMPT_ROWS=[['card',(globalThis.__dshTavernT?.("stageAssetPackCardUi.45512324") ?? "人物卡上下文")],['protocol',(globalThis.__dshTavernT?.("stageAssetPackCardUi.b4f3ea67") ?? "导演职责与协议")],['commands',(globalThis.__dshTavernT?.("stageAssetPackCardUi.2a5ee225") ?? "导演指令")],['styles',(globalThis.__dshTavernT?.("common.7112d0ef") ?? "演出风格")],['catalogue',(globalThis.__dshTavernT?.("assetCatalogue.67814344") ?? "素材清单")],['story',(globalThis.__dshTavernT?.("contextWindowModel.cbeffbe8") ?? "剧情")],['mods',(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组")],['guidance',(globalThis.__dshTavernT?.("stageAssetPackCardUi.392cd665") ?? "演出指引")],['request',(globalThis.__dshTavernT?.("stageAssetPackCardUi.e4a516cc") ?? "临时要求")],['tool',(globalThis.__dshTavernT?.("requestContext.8089ce21") ?? "工具定义")],['frame',(globalThis.__dshTavernT?.("stageAssetPackCardUi.4d40b465") ?? "拼接与封装")]];
const MOD_PROMPT_ROLES={commands:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a7b74927") ?? "命令说明"),candidates:(globalThis.__dshTavernT?.("stageAssetPackCardUi.3ece751d") ?? "候选素材"),state:(globalThis.__dshTavernT?.("common.045859e7") ?? "当前状态"),context:(globalThis.__dshTavernT?.("stageAssetPackCardUi.d9aa9fe0") ?? "上下文"),rules:(globalThis.__dshTavernT?.("stageAssetPackCardUi.84bd36a8") ?? "使用规则")};
const PROMPT_PIECE_NAMES={director:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b4f3ea67") ?? "导演职责与协议"),role:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b4f3ea67") ?? "导演职责与协议"),task:(globalThis.__dshTavernT?.("stageAssetPackCardUi.60849fa7") ?? "导演协议"),'incremental-task':(globalThis.__dshTavernT?.("stageAssetPackCardUi.d322a9ce") ?? "本次任务参数"),'sound-rules':(globalThis.__dshTavernT?.("stageAssetPackCardUi.1559ede9") ?? "声音规则"),'widget-rules':(globalThis.__dshTavernT?.("stageAssetPackCardUi.34ef7a38") ?? "模组规则"),'phone-rules':(globalThis.__dshTavernT?.("stageAssetPackCardUi.875e101c") ?? "手机短信规则"),
  'command-guidance':(globalThis.__dshTavernT?.("stageAssetPackCardUi.66015c1a") ?? "指令说明"),'allowed-commands':(globalThis.__dshTavernT?.("stageAssetPackCardUi.7cd0b088") ?? "本轮可用指令列表"),'stage-assets-lead':(globalThis.__dshTavernT?.("stageAssetPackCardUi.584dc300") ?? "素材清单说明"),'admission-command-guidance':(globalThis.__dshTavernT?.("stageAssetPackCardUi.42dd4ecc") ?? "本轮可用指令"),performances:(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"),'performance-combinations':(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"),'style.lead':(globalThis.__dshTavernT?.("stageAssetPackCardUi.d6a248a0") ?? "引导语"),'command-schema':(globalThis.__dshTavernT?.("stageAssetPackCardUi.682a0006") ?? "指令参数格式"),'tool-frame':(globalThis.__dshTavernT?.("stageAssetPackCardUi.6dbfa1d4") ?? "提交工具"),
  'actors.constant':(globalThis.__dshTavernT?.("stageAssetPackCardUi.dd816f00") ?? "常驻人物"),'actors.turn':(globalThis.__dshTavernT?.("stageAssetPackCardUi.a184cb1f") ?? "本轮人物"),actors:(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),outfits:(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装"),roster:(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),'phone-roster':(globalThis.__dshTavernT?.("stageAssetPackCardUi.f7d3653a") ?? "手机联系人"),contacts:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f7d3653a") ?? "手机联系人"),'widget-catalogue':(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"),scenes:(globalThis.__dshTavernT?.("common.b13d33a5") ?? "背景"),music:'BGM',sfx:(globalThis.__dshTavernT?.("common.505e64c2") ?? "音效"),looks:(globalThis.__dshTavernT?.("common.be1ce2e0") ?? "滤镜"),
  'cue-guidance':(globalThis.__dshTavernT?.("stageAssetPackCardUi.b31c5252") ?? "场景提示"),'music-state':(globalThis.__dshTavernT?.("stageAssetPackCardUi.29939e96") ?? "音乐状态"),'state-hints':(globalThis.__dshTavernT?.("stageAssetPackCardUi.1fd9efb7") ?? "状态提示"),progress:(globalThis.__dshTavernT?.("stageAssetPackCardUi.6af0b717") ?? "执行反馈"),
  carried:(globalThis.__dshTavernT?.("stageAssetPackCardUi.68b1153b") ?? "沿用的舞台状态"),state:(globalThis.__dshTavernT?.("stageAssetPackCardUi.68b1153b") ?? "沿用的舞台状态"),reply:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f2028600") ?? "本轮正文"),paragraphs:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f2028600") ?? "本轮正文"),backlog:(globalThis.__dshTavernT?.("stageAssetPackCardUi.07215487") ?? "前文"),messages:(globalThis.__dshTavernT?.("stageAssetPackCardUi.9328f1c0") ?? "剧情与素材"),guidance:(globalThis.__dshTavernT?.("stageAssetPackCardUi.ca55f0b7") ?? "本次临时要求"),tools:(globalThis.__dshTavernT?.("stageAssetPackCardUi.bf91bd4c") ?? "提交工具的参数格式"),'tool-schema':(globalThis.__dshTavernT?.("stageAssetPackCardUi.bf91bd4c") ?? "提交工具的参数格式"),
  'stable-prefix':(globalThis.__dshTavernT?.("stageAssetPackCardUi.84d41061") ?? "角色设定与常驻世界书"),worldbook:(globalThis.__dshTavernT?.("stageAssetPackCardUi.afdb3de2") ?? "本轮触发的世界书"),'foreground-reads':(globalThis.__dshTavernT?.("stageAssetPackCardUi.8212bea1") ?? "正文查阅过的世界书"),dynamic:(globalThis.__dshTavernT?.("stageAssetPackCardUi.938a70a1") ?? "指南与当前变量"),'card-system':(globalThis.__dshTavernT?.("stageAssetPackCardUi.b4f35369") ?? "人物卡系统指令"),'card-post-history':(globalThis.__dshTavernT?.("stageAssetPackCardUi.495544f7") ?? "人物卡后置指令")};
// the turn-local director inputs kept out of the cached system prefix (场景提示,
// 音乐状态, 状态提示) sit with the turn's other state in 剧情, not under 导演职责与协议.
const PROMPT_ROW_OF={'command-guidance':'commands','allowed-commands':'guidance','admission-command-guidance':'guidance',performances:'guidance','cue-guidance':'story','music-state':'story','state-hints':'story',carried:'story',state:'story',reply:'story',paragraphs:'story',backlog:'story',messages:'story',progress:'story',
  tools:'tool','tool-schema':'tool',guidance:'request',outfits:'catalogue',roster:'catalogue','phone-roster':'catalogue',contacts:'catalogue','widget-catalogue':'catalogue',scenes:'catalogue',music:'catalogue',sfx:'catalogue',looks:'catalogue',
  'stable-prefix':'card',worldbook:'card','foreground-reads':'card',dynamic:'card','card-system':'card','card-post-history':'card'};
const promptTokens=value=>Number.isSafeInteger(value)&&value>=0?value:null;
const promptSum=items=>items.every(item=>item.tokens!==null)?items.reduce((sum,item)=>sum+item.tokens,0):null;
const promptTokenText=value=>value===null?'':(globalThis.__dshTavernT ? globalThis.__dshTavernT("requestContext.502e09db", { p0: value.toLocaleString('en-US') }) : ('约 '+value.toLocaleString('en-US')+' tokens'));
const promptBytes=text=>new TextEncoder().encode(String(text??'')).length;
// The director's local estimate (lib/domain/stage-director-tokens.js estimateDirectorTokens, same weights), for the parts
// the panel cuts out itself (the command schemas, the joins).
function promptTokenEstimate(text) {
  let half=0;
  for(const piece of String(text??'').match(/[A-Za-z]+|[0-9]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|\r?\n|[^\p{L}\p{N}\s]+|[^\s]/gu)||[]){
    if(/^[A-Za-z]+$/.test(piece))half+=2*Math.ceil(piece.length/4);
    else if(/^[0-9]+$/.test(piece))half+=2*Math.ceil(piece.length/3);
    else if(/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u.test(piece))half+=3;
    else half+=2*Math.ceil([...piece].length/2);
  }
  return Math.ceil(half/2);
}
function directorPromptRow(key) {
  if(/^style\./.test(key))return 'styles';
  if(/^mod\./.test(key))return 'mods';
  if(/^catalogue[.-]/.test(key)||/^actors(\.|$)/.test(key))return 'catalogue';
  return PROMPT_ROW_OF[key]||'protocol';
}
// A piece of the director prompt is named by what it is; a catalogue entry carries no name of its own (its verbatim text
// is the content, shown inside its kind's group). A 演出风格 entry is named by its title (the entry's name).
function directorPieceName(key,text,title) {
  if(/^style\.(card|player)\./.test(key))return typeof title==='string'&&title?title:(globalThis.__dshTavernT?.("common.7112d0ef") ?? "演出风格");
  if(/^catalogue\./.test(key))return '';
  if(/^catalogue-digest-/.test(key))return (globalThis.__dshTavernT?.("stageAssetPackCardUi.7f6d4982") ?? "分类摘要");
  return PROMPT_PIECE_NAMES[key]||(globalThis.__dshTavernT?.("stageAssetPackCardUi.eb401e2f") ?? "其他内容");
}
// 素材清单 groups — one per asset kind, in the library's kind order (人物 first).
function catalogueGroup(key) {
  let m=/^catalogue\.([^.]+)\./.exec(key);if(m)return m[1];
  m=/^catalogue-digest-(.+)$/.exec(key);if(m)return kinds[m[1]]?m[1]:m[1]==='scenes'?'backgrounds':'other';
  if(/^actors(\.|$)/.test(key)||['outfits','roster','phone-roster'].includes(key))return 'figures';
  return {'widget-catalogue':'widgets',contacts:'widgets',scenes:'backgrounds',music:'music',sfx:'sfx',looks:'looks'}[key]||'other';
}
// The kind whose packs a pack-owned piece without explicit pack ids comes from (outfits, the turn's actors, performances).
const promptPieceKind=(row,key)=>row==='catalogue'?catalogueGroup(key):key==='performances'?'performances':null;
function directorSectionPieces(result) {
  return (Array.isArray(result?.sections)?result.sections:[]).filter(Boolean).flatMap(item=>{
    const key=String(item.key||''),text=typeof item.text==='string'?item.text:item.text==null?'':JSON.stringify(item.text),kind=item.source?.kind,row=directorPromptRow(key);
    const packIds=item.source?.packId?[item.source.packId]:Array.isArray(item.source?.packs)?item.source.packs.filter(id=>typeof id==='string'):[];
    // A mod section: 「物品演出 · 命令说明」 (an older host without the name or role still says 模组).
    const mod=kind==='mod'?{modId:typeof item.source.modId==='string'?item.source.modId:'',modName:typeof item.source.name==='string'&&item.source.name?item.source.name:(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"),role:MOD_PROMPT_ROLES[item.source.role]?item.source.role:''}:null;
    const piece={key,row,name:mod?[mod.modName,MOD_PROMPT_ROLES[mod.role]].filter(Boolean).join(' · '):directorPieceName(key,text,item.title),...mod,kind,packIds,assetId:typeof item.source?.assetId==='string'?item.source.assetId:undefined,packKind:promptPieceKind(row,key),placement:item.source?.placement,tokens:promptTokens(item.tokens),text};
    return [piece];
  });
}
const promptRowName=id=>DIRECTOR_PROMPT_ROWS.find(([key])=>key===id)?.[1]||(globalThis.__dshTavernT?.("stageAssetPackCardUi.eb401e2f") ?? "其他内容");
function promptRowsOf(pieces,order) {
  const rows=new Map();
  for(const piece of pieces){if(!rows.has(piece.row))rows.set(piece.row,[]);rows.get(piece.row).push(piece);}
  return [...rows].sort(([a,ap],[b,bp])=>order(a,ap)-order(b,bp)).map(([id,own])=>({id,name:promptRowName(id),kinds:own.map(piece=>piece.kind),tokens:promptSum(own),
    bytes:own.reduce((sum,piece)=>sum+(piece.bytes??promptBytes(piece.text)),0),pieces:own}));
}
// previewStageDirectorPrompt without the request itself (an older host) → its sections grouped in the rows' order.
function directorPromptRows(result) {
  const rank=id=>DIRECTOR_PROMPT_ROWS.findIndex(([key])=>key===id);
  return promptRowsOf(directorSectionPieces(result).filter(piece=>piece.text||piece.row!=='commands'),(id)=>rank(id));
}
// Every op schema list of the submit tool (the oneOf whose items each name one op).
function commandSchemaLists(value,found=[]) {
  if(Array.isArray(value)){for(const item of value)commandSchemaLists(item,found);return found;}
  if(!value||typeof value!=='object')return found;
  for(const [key,item] of Object.entries(value)){
    if((key==='oneOf'||key==='anyOf')&&Array.isArray(item)&&item.length&&item.every(entry=>typeof entry?.properties?.op?.const==='string'))found.push(item);
    else commandSchemaLists(item,found);
  }
  return found;
}
// the real director request, byte for byte. Each place the request
// carries text — the system prompt, every text part of the messages, the tools JSON — is cut at the preview sections
// (found verbatim; a turn section is anchored on its key in the user JSON) and the op schemas; what
// is left over (the joins: new lines, section tags, JSON keys and brackets) is a 拼接与封装 piece, and so is the
// message envelope (roles, part wrappers and the JSON escaping of the texts). The escaping is counted in bytes only: the
// provider decodes it, so the model never reads it as tokens. Rows come in the order the request first
// uses them; within a row the pieces keep the request's order and say where they go (at). Null without `system`.
const PROMPT_ANCHORS={'allowed-commands':'allowedCommands',carried:'carried',reply:'reply',outfits:'outfits','actors.turn':'actors',contacts:'contacts',progress:'progress'};
function directorWire(result) {
  if(typeof result?.system!=='string')return null;
  const places=[{at:'system',text:result.system}],messages=Array.isArray(result.messages)?result.messages:[];
  messages.forEach((message,index)=>{const parts=typeof message?.content==='string'?[{text:message.content}]:Array.isArray(message?.content)?message.content:[];
    for(const part of parts)if(typeof part?.text==='string')places.push({at:message.role==='system'?'system':'user',text:part.text,message:index});});
  if(Array.isArray(result.tools))places.push({at:'tools',text:JSON.stringify(result.tools)});
  for(const place of places)place.claims=[];
  const free=(place,start,end)=>place.claims.every(c=>end<=c.start||start>=c.end);
  const find=(place,text,anchor)=>{const needle=anchor?'"'+anchor+'":'+text:text,skip=needle.length-text.length;
    for(let i=place.text.indexOf(needle);i>=0;i=place.text.indexOf(needle,i+1))if(free(place,i+skip,i+skip+text.length))return i+skip;return -1;};
  const unplaced=[],pieces=directorSectionPieces(result).filter(piece=>piece.row!=='tool');
  // Longest first, so a short text never takes a place inside a longer one.
  for(const piece of [...pieces].sort((a,b)=>b.text.length-a.text.length)){
    if(!piece.text)continue;
    const turn=piece.placement==='turn'||piece.kind==='turn'||piece.kind==='request'||Object.hasOwn(PROMPT_ANCHORS,piece.key);
    let placed=false;
    for(const at of turn?['user','system']:['system','user'])for(const place of places)if(!placed&&place.at===at){
      const start=find(place,piece.text,PROMPT_ANCHORS[piece.key]);if(start>=0){place.claims.push({start,end:start+piece.text.length,piece});placed=true;}}
    if(!placed)unplaced.push(piece.key);
  }
  const tools=places.find(place=>place.at==='tools');
  // The sending mods (id, display name, each command's 命令说明 by its key) name the mod commands in the reference.
  const mods=[];for(const piece of directorSectionPieces(result))if(piece.kind==='mod'&&piece.modId){let mod=mods.find(row=>row.modId===piece.modId);if(!mod)mods.push(mod={modId:piece.modId,modName:piece.modName,commands:{}});if(piece.role==='commands')mod.commands[piece.key]=piece.text;}
  if(tools)for(const list of commandSchemaLists(result.tools)){const text=JSON.stringify(list),start=tools.text.indexOf(text);
    if(start>=0&&free(tools,start+1,start+text.length-1))tools.claims.push({start:start+1,end:start+text.length-1,piece:{key:'command-schema',row:'commands',name:PROMPT_PIECE_NAMES['command-schema'],kind:'engine',text:text.slice(1,-1),items:list.map(item=>JSON.stringify(item)),mods}});}
  const all=[],layout=[];
  places.forEach((place,index)=>{
    place.claims.sort((a,b)=>a.start-b.start);
    const segments=[];let at=0;
    const gap=end=>{if(end>at)segments.push({start:at,text:place.text.slice(at,end)});};
    for(const claim of place.claims){gap(claim.start);segments.push({start:claim.start,piece:claim.piece});at=claim.end;}
    gap(place.text.length);
    for(const segment of segments){
      const piece=segment.piece||(place.at==='tools'?{key:'tool-frame',row:'tool',name:PROMPT_PIECE_NAMES['tool-frame'],kind:'engine',text:segment.text}:{key:'frame',row:'frame',name:'',kind:'engine',text:segment.text});
      all.push({...piece,at:place.at,place:index,offset:segment.start,tokens:piece.items||!segment.piece?promptTokenEstimate(piece.text):piece.tokens??promptTokenEstimate(piece.text)});
    }
    if(place.at!=='tools'&&segments.some(segment=>!segment.piece))layout.push({at:place.at,place:index,segments:segments.map(segment=>segment.piece?{slot:promptRowName(segment.piece.row)}:{text:segment.text})});
  });
  // The message envelope: the messages JSON minus the texts it carries.
  const texts=places.filter(place=>place.message!==undefined),json=JSON.stringify(messages);
  const envelope=promptBytes(json)-texts.reduce((sum,place)=>sum+promptBytes(place.text),0);
  if(messages.length&&envelope>0){
    let n=0;const skeleton=JSON.stringify(messages.map(message=>({...message,content:typeof message?.content==='string'?'\u0000':Array.isArray(message?.content)?message.content.map(part=>typeof part?.text==='string'?{...part,text:'\u0000'}:part):message?.content})));
    const first=places.findIndex(place=>place.message!==undefined);
    const piece={key:'envelope',row:'frame',name:(globalThis.__dshTavernT?.("stageAssetPackCardUi.518dd178") ?? "消息封装"),kind:'engine',at:'user',place:first,offset:-1,bytes:envelope,
      text:skeleton.split('"\\u0000"').join('\u0000').split('\u0000').map((part,i)=>i?'"⟨'+(++n)+'⟩"'+part:part).join(''),
      tokens:promptTokenEstimate(skeleton.split('"\\u0000"').join('""'))};
    all.push(piece);layout.push({at:'user',place:first,envelope:true,text:piece.text,bytes:envelope});
  }
  const order=(a,b)=>a.place-b.place||a.offset-b.offset;
  all.sort(order);
  const firstUse=new Map();all.forEach((piece,index)=>{if(!firstUse.has(piece.row))firstUse.set(piece.row,index);});
  const rows=promptRowsOf(all,id=>id==='frame'?Infinity:firstUse.get(id));
  // The tools as sent, for 工具定义's readable view (its pieces are the JSON around the op schemas).
  const toolRow=rows.find(row=>row.id==='tool');if(toolRow&&Array.isArray(result.tools))toolRow.tools=result.tools;
  const frame=rows.find(row=>row.id==='frame');if(frame){frame.layout=layout.sort((a,b)=>a.place-b.place||(a.envelope?-1:0)-(b.envelope?-1:0));frame.overview=promptOverview(places,all);}
  // 指令参数格式's chips: what this turn offers per kind, and the registry's own account of each command (describe()).
  const schema=all.find(piece=>piece.key==='command-schema');if(schema){schema.choices=promptChoices(all);schema.described=Array.isArray(result.commands)?result.commands:[];}
  const bytes={system:promptBytes(result.system),messages:promptBytes(json),tools:tools?promptBytes(tools.text):0};
  return {rows,unplaced,bytes:{...bytes,total:bytes.system+bytes.messages+bytes.tools},covered:rows.reduce((sum,row)=>sum+row.bytes,0)};
}
// 拼接与封装 as a map of the request — one block per place the request
// carries text (系统 / 本轮消息 / 工具), in order: the rows as runs (a join between two pieces of the same row folds into its
// run) and the joins between them; then the message envelope.
function promptOverview(places,all) {
  const blocks=[];
  places.forEach((place,index)=>{
    const own=all.filter(piece=>piece.place===index&&piece.key!=='envelope');if(!own.length)return;
    const items=[];
    own.forEach((piece,i)=>{const last=items[items.length-1];
      if(piece.row==='frame'){if(last?.row&&own[i+1]?.row===last.row)return;items.push({join:piece.text});return;}
      if(last?.row===piece.row)last.tokens+=piece.tokens||0;else items.push({row:piece.row,name:promptRowName(piece.row),tokens:piece.tokens||0});});
    blocks.push({at:place.at,tokens:own.reduce((sum,piece)=>sum+(piece.tokens||0),0),items});
  });
  const envelope=all.find(piece=>piece.key==='envelope');
  if(envelope)blocks.push({envelope:true,tokens:envelope.tokens,bytes:envelope.bytes});
  return blocks;
}
// What this turn offers per kind (素材清单, the cast and their outfits) as labels, for the chips of 指令参数格式; a kind
// whose text this view cannot read is left out (its chip then shows no count).
function promptChoices(pieces) {
  const out={},unread=new Set();
  const add=(kind,label)=>(out[kind]||(out[kind]=[])).push(label);
  for(const piece of pieces){
    if(piece.row!=='catalogue'&&piece.key!=='performances')continue;
    const kind=piece.key==='performances'?'performances':catalogueGroup(piece.key),entries=catalogueEntries(piece.text);
    if(!entries){unread.add(kind);continue;}
    for(const entry of entries){add(kind,entry.label||entry.ref);if(kind==='figures')for(const item of entry.variants)add('outfits',item.label||item.key);}
  }
  for(const kind of unread)delete out[kind];
  return {byKind:out,unread:[...unread]};
}
// A handle the director sees (素材清单, the cast, contacts) → its name, so 剧情 reads names where the text has handles.
function promptHandleNames(pieces) {
  const names={};
  for(const piece of pieces)if(piece.row==='catalogue')for(const entry of catalogueEntries(piece.text)||[])if(entry.ref&&entry.label)names[entry.ref]=entry.label;
  return names;
}
// the source column names where a part comes from — 全局, 本卡, the packs by name, 本轮 —
// never the bare word 素材包. A pack piece without its own pack ids falls back to the used packs that have its kind.
const stagePackName=(ctx,id)=>ctx?.packs?.find(pack=>pack.manifest?.id===id)?.manifest.name||(globalThis.__dshTavernT?.("assetPackUi.63250061") ?? "缺失的素材包");
// a pack-derived source counts its packs by lamp — 「全局素材包 2，本卡素材包 1」
// (蓝灯 packs are 全局, the card's other packs 本卡; a side with none is left out). The names (display names only,
// 「全局：A、B　本卡：C」) are only in the tooltip. → {owners,ownersTitle}
function promptPackScope(ctx,ids) {
  const global=ctx?.binding?.globalEnabledPackIds||[],unique=[...new Set(ids)],names=list=>[...new Set(list.map(id=>stagePackName(ctx,id)))].join('、');
  const lit=unique.filter(id=>global.includes(id)),card=unique.filter(id=>!global.includes(id));
  return {owners:[lit.length?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.a062769f", { p0: lit.length }) : ('全局素材包 '+lit.length)):'',card.length?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.37bd4b12", { p0: card.length }) : ('本卡素材包 '+card.length)):''].filter(Boolean).join('，'),
    ownersTitle:[lit.length?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.bdb62b42", { p0: names(lit) }) : ('全局：'+names(lit))):'',card.length?(globalThis.__dshTavernT ? globalThis.__dshTavernT("modConfigUi.f9cfb5fc", { p0: names(card) }) : ('本卡：'+names(card))):''].filter(Boolean).join('　')};
}
function promptPackIds(ctx,pieces) {
  const ids=[];
  for(const piece of pieces)if(piece.kind==='pack')for(const id of piece.packIds?.length?piece.packIds:piece.packKind?stageKindPacks(ctx,piece.packKind).map(pack=>pack.manifest.id):[])if(!ids.includes(id))ids.push(id);
  return ids;
}
// → {owners,ownersTitle}: a row with pack pieces counts its packs by lamp; any other keeps its short scope.
function promptSources(ctx,pieces) {
  const ids=promptPackIds(ctx,pieces);
  if(ids.length)return promptPackScope(ctx,ids);
  const scopes=new Set(pieces.map(piece=>piece.kind==='request'?'turn':piece.kind));
  // a mod's part is owned by the mod, by its display name.
  const mods=[...new Set(pieces.filter(piece=>piece.kind==='mod').map(piece=>piece.modName||(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组")))];
  const owners=[...mods,...(scopes.has('engine')?[(globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局")]:[]),...(scopes.has('card')?[(globalThis.__dshTavernT?.("common.a03a7ec9") ?? "本卡")]:[]),...(scopes.has('pack')?[(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包")]:[]),...(scopes.has('turn')?[(globalThis.__dshTavernT?.("stageAssetPackCardUi.8214e43d") ?? "本轮")]:[])].join('、');
  return {owners,ownersTitle:owners};
}
// getDialogueBubbles `injection` → stage-1 rows: 对白格式, then one row per figure emotion entry (its pack by name).
// an emotion entry's source is its packs by lamp (the shared roster: the
// packs of the figures it covers); the sent text is untouched.
function storyPartOwners(part,ctx) {
  const ids=Array.isArray(part.packs)?part.packs.filter(id=>typeof id==='string'):part.figure&&part.figure!=='common-roster'?[String(part.figure).split('/')[0]]:[];
  if(ctx&&ids.length)return promptPackScope(ctx,ids);
  const owners=(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包");
  return {owners,ownersTitle:owners};
}
function storyPromptRows(story,ctx) {
  const rows=(story?.parts||[]).map((part,index)=>part.key==='figure'
    ?{id:'figure:'+(part.figure||index),name:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a552ae2b") ?? "说话人名单"),...storyPartOwners(part,ctx),tokens:promptTokens(part.tokens),figure:part.figure,recalled:!part.constant,pieces:[{text:part.text,tokens:promptTokens(part.tokens)}]}
    :{id:part.key,name:part.name||(part.key==='format'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.8555fe52") ?? "对白格式"):part.key),owners:part.owners||(globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局"),tokens:promptTokens(part.tokens),voice:part.voice||null,pieces:[{text:part.text,tokens:promptTokens(part.tokens)}]});
  // a bubble entry the worldbook holds that the settings no longer produce (another
  // card's, left in a copied card's book) still reaches the story model: it is listed as it is sent ({{user}} filled in).
  const sent=new Set((story?.parts||[]).map(part=>part.text)),user=story?.userName||(globalThis.__dshTavernT?.("common.5630b886") ?? "你");
  for(const entry of story?.entries||[]){const text=String(entry.text||'').split('{{user}}').join(user);if(sent.has(text))continue;sent.add(text);
    rows.push({id:'entry:'+rows.length,name:String(entry.comment||(globalThis.__dshTavernT?.("stageAssetPackCardUi.8555fe52") ?? "对白格式")).replace(/（由「对话气泡」设置维护）$/,''),owners:entry.bookName||(globalThis.__dshTavernT?.("stageAssetPackCardUi.cbef3fd2") ?? "本卡世界书"),
      tokens:promptTokenEstimate(text),recalled:!entry.constant,leftover:true,pieces:[{text,tokens:promptTokenEstimate(text)}]});}
  return rows;
}

// The director rows with an empty 演出风格 row (its pencil opens the 素材库) and an empty 导演指令 row (holds the chips) when
// nothing of theirs is sent.
function promptWithStyles(rows) {
  const next=[...rows],after=(id,anchors)=>{if(next.some(row=>row.id===id))return;const at=anchors.map(key=>next.findIndex(row=>row.id===key)).find(index=>index>=0);
    next.splice(at===undefined?0:at+1,0,{id,name:promptRowName(id),kinds:[],tokens:0,bytes:0,pieces:[]});};
  after('commands',['protocol','card']);after('styles',['commands']);
  return next;
}
// 演出风格 opened — every piece verbatim, in the order sent: the lead-in
// (引导语), then equal entries, card first and global next: the entry's name · its pack,
// its tokens, a 「›」 to that entry in the 素材库, and the text.
function PromptStyles({ctx,row}) {
  if(!row.pieces.length)return h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.57efddd0") ?? "没有启用的演出风格，不加入内容")});
  return row.pieces.map((piece,index)=>{
    const place=piece.at&&(index===0||row.pieces[index-1].at!==piece.at)?h(PromptAt,{at:piece.at}):null;
    const packId=piece.packIds?.[0],entry=piece.key!=='style.lead'&&packId;
    const name=entry?piece.name+' · '+stagePackName(ctx,packId):piece.name;
    const jump=entry&&piece.assetId&&h('button',{type:'button',className:'ap-kind-jump','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.e1c0bbcd", { p0: piece.name }) : ('在舞台素材查看 '+piece.name)),title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b015af53") ?? "在舞台素材查看"),onClick:()=>ctx.openPack(packId,'directions',piece.assetId)},h(Glyph,{name:'chevRight'}));
    return h('div',{key:index,className:'ap-prompt-piece'+(entry?' is-style-entry':'')},
      h('div',{className:'ap-prompt-piece-head'},place,name&&h('span',null,name),
        piece.tokens!==null&&h('span',{className:'ap-prompt-tokens',title:promptBytesTitle(piece)},promptTokenText(piece.tokens)),jump||null),
      h('pre',null,piece.text||(globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")));});
}
// One verbatim text. Long or multi-line texts start as one line and open in place (Enter / click); short ones just show.
function PromptRaw({text}) {
  const [open,setOpen]=React.useState(false),value=text||(globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）"),long=value.length>72||value.includes('\n');
  if(!long)return h('div',{className:'ap-prompt-raw'},h('code',null,value));
  return h('button',{type:'button',className:'ap-prompt-raw is-long','aria-expanded':open,title:open?(globalThis.__dshTavernT?.("common.5d581564") ?? "收起"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.cabb83a7") ?? "展开全文"),onClick:()=>setOpen(!open)},h('code',null,value));
}
// a JSON text reads structurally — values with their real line breaks, a
// long string as a text block, a run of like objects (the judge's questions, candidates) as a counted list that folds,
// one row per item — and 「原始」 shows the text exactly as sent. promptJson(text) is the ordered tree, and only when
// writing it back gives the text byte for byte (else null: the text shows as it is), so the structured view never
// drops or changes a byte; token and byte counts are the text's own.
const PJ_STR=/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y,PJ_NUM=/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y,PJ_LIT=/true|false|null/y;
function promptJson(text) {
  if(typeof text!=='string'||!/^[[{]/.test(text))return null;
  let at=0;
  const token=re=>{re.lastIndex=at;const m=re.exec(text);if(!m)throw new SyntaxError('json');at=re.lastIndex;return m[0];};
  const eat=ch=>{if(text[at]!==ch)throw new SyntaxError('json');at++;};
  const value=()=>{
    const ch=text[at];
    if(ch==='{'){at++;const entries=[];if(text[at]!=='}')for(;;){const key=JSON.parse(token(PJ_STR));eat(':');entries.push([key,value()]);if(text[at]!==',')break;at++;}eat('}');return {type:'object',entries};}
    if(ch==='['){at++;const items=[];if(text[at]!==']')for(;;){items.push(value());if(text[at]!==',')break;at++;}eat(']');return {type:'array',items};}
    if(ch==='"')return {type:'string',value:JSON.parse(token(PJ_STR))};
    return {type:'raw',raw:token(ch==='t'||ch==='f'||ch==='n'?PJ_LIT:PJ_NUM)};
  };
  try{const tree=value();return at===text.length&&promptJsonText(tree)===text?tree:null;}catch(_){return null;}
}
function promptJsonText(node) {
  if(node.type==='object')return '{'+node.entries.map(([key,item])=>JSON.stringify(key)+':'+promptJsonText(item)).join(',')+'}';
  if(node.type==='array')return '['+node.items.map(promptJsonText).join(',')+']';
  return node.type==='string'?JSON.stringify(node.value):node.raw;
}
const PJ_LIST_MIN=3,PJ_OPEN_MAX=8,PJ_INLINE=40;
const pjNested=node=>node.type==='object'||node.type==='array';
const pjChildren=node=>node.type==='object'?node.entries:node.items.map((item,index)=>[String(index),item]);
const pjShort=node=>!pjNested(node)&&!(node.type==='string'&&(node.value.length>PJ_INLINE||node.value.includes('\n')));
const pjCompact=node=>pjNested(node)&&pjChildren(node).length<=6&&pjChildren(node).every(([,item])=>pjShort(item));
const pjList=node=>pjNested(node)&&pjChildren(node).length>=PJ_LIST_MIN&&pjChildren(node).every(([,item])=>item.type==='object');
// A list item's id: its key in an object, else its own id / name field (shown first, not repeated among the fields).
function pjItem(parent,[key,node]) {
  if(parent.type==='object')return {id:key,fields:node.entries};
  const own=node.entries.find(([name,item])=>['id','name'].includes(name)&&item.type==='string'&&pjShort(item));
  return own?{id:own[1].value,fields:node.entries.filter(entry=>entry!==own)}:{id:key,fields:node.entries};
}
function PromptJsonScalar({node}) {
  return node.type==='string'?h('span',{className:'ap-json-string'},node.value||'“”'):h('span',{className:'ap-json-raw-value'},node.raw);
}
function PromptJsonInline({node}) {
  return h('span',{className:'ap-json-inline'},(node.type==='array'&&!node.items.length)||(node.type==='object'&&!node.entries.length)?h('span',{className:'ap-json-raw-value'},node.type==='array'?'[]':'{}'):
    pjChildren(node).map(([key,item],index)=>h('span',{key:index,className:'ap-json-pair'},node.type==='object'&&h('span',{className:'ap-json-key'},key),h(PromptJsonScalar,{node:item}))));
}
function PromptJsonList({label,node}) {
  const items=pjChildren(node),[open,setOpen]=React.useState(items.length<=PJ_OPEN_MAX),id=React.useId();
  return h('div',{className:'ap-json-list'},
    h('div',{className:'ap-json-list-head'},h('button',{type:'button','aria-expanded':open,'aria-controls':id,onClick:()=>setOpen(!open)},h(Glyph,{name:'chevRight'}),
      label&&h('span',{className:'ap-json-key'},label),h('span',{className:'ap-prompt-group-count'},items.length))),
    open&&h('ol',{id,className:'ap-json-items'},items.map((entry,index)=>{const {id:itemId,fields}=pjItem(node,entry);
      return h('li',{key:index,className:'ap-json-item'},h('code',{className:'ap-json-id'},itemId),
        fields.map(([key,item],i)=>!pjNested(item)||pjCompact(item)?h('span',{key:i,className:'ap-json-pair'+(pjShort(item)?'':' is-long')},h('span',{className:'ap-json-key'},key),
            pjShort(item)?h(PromptJsonScalar,{node:item}):pjNested(item)?h(PromptJsonInline,{node:item}):h('span',{className:'ap-json-text'},item.value)):
          h('div',{key:i,className:'ap-json-field is-block'},h('span',{className:'ap-json-key'},key),h(PromptJsonNode,{node:item}))));})));
}
function PromptJsonNode({node,label}) {
  if(!pjNested(node))return pjShort(node)?h(PromptJsonScalar,{node}):h('div',{className:'ap-json-text'},node.value);
  if(pjList(node))return h(PromptJsonList,{label,node});
  if(pjCompact(node))return h(PromptJsonInline,{node});
  return h('div',{className:'ap-json-fields'},pjChildren(node).map(([key,item],index)=>pjList(item)?h(PromptJsonList,{key:index,label:key,node:item}):
    h('div',{key:index,className:'ap-json-field'+(pjShort(item)||pjCompact(item)?'':' is-block')},h('span',{className:'ap-json-key'},key),h(PromptJsonNode,{node:item}))));
}
// the text as sent is the row's 「查看原文」 (on its header), not a toggle here.
function PromptJson({tree}) {
  return h('div',{className:'ap-json'},h('div',{className:'ap-json-tree'},h(PromptJsonNode,{node:tree})));
}
// 指令参数格式 reads like the commands themselves. One row per command
// target (the command name minus its last word: cast, music, cg.focus…) in 可用演出's groups (the registry's), then mods,
// then the rest; under it one line per verb, each carrying its own arguments — the required ones, then one dashed box
// 「可选」 holding the optional ones, where arguments the registry marks mutually exclusive (`exclusive`) read 「a 或 b」.
// A value reads as what to give: an asset or an actor is a chip with how many this turn offers (it opens them), a value
// set one segmented chip, a number its range, a flag `true`, text its length. The argument's own name comes first
// (`name:`) only where the value alone does not say which argument it is. Hovering a verb shows its full command name
// with the registry's Chinese label and help; hovering an argument, its name and the description the model gets.
// Everything is derived from the schema shape and the registry, never from a command's name, so renamed or new
// commands still read. 「查看原文」 (on the header) shows the text exactly as sent; the view never changes what is sent.
const schemaObject=value=>value&&typeof value==='object'&&!Array.isArray(value);
const schemaChip=value=>value===null?(globalThis.__dshTavernT?.("mvuVariables.82ca4a6b") ?? "空"):typeof value==='string'?value:JSON.stringify(value);
const schemaNum=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
const schemaOp=s=>schemaObject(s)&&schemaObject(s.properties)&&schemaObject(s.properties.op)&&(typeof s.properties.op.const==='string'||typeof s.properties.op.pattern==='string');
const schemaOpName=s=>typeof s.properties.op.const==='string'?s.properties.op.const:s.properties.op.pattern;
const schemaVariants=s=>[...(Array.isArray(s.anyOf)?s.anyOf:[]),...(Array.isArray(s.oneOf)?s.oneOf:[])].filter(schemaObject);
const schemaOpList=s=>{const ops=schemaVariants(s);return ops.length&&ops.every(schemaOp)?ops:null;};
const schemaProps=(schema,skip)=>schemaObject(schema.properties)?Object.entries(schema.properties).filter(([name,s])=>name!==skip&&schemaObject(s)):[];
const schemaNote=s=>typeof s.description==='string'&&s.description?s.description:schemaObject(s.items)&&typeof s.items.description==='string'?s.items.description:'';
const hasHan=text=>/\p{Script=Han}/u.test(String(text||''));
const isActorRef=s=>schemaObject(s)&&typeof s.$ref==='string'&&/\/actor$/.test(s.$ref);
// The fields of a registered command that take an actor (its own schema, built with every dimension on).
function commandActorFields(def) {
  const fields=new Set();
  try{
    const all=new Proxy({},{get:()=>true});
    const walk=(s,name,depth)=>{if(!schemaObject(s)||depth>6)return;if(name&&(isActorRef(s)||isActorRef(s.items)))fields.add(name);
      for(const [key,item] of Object.entries(schemaObject(s.properties)?s.properties:{}))walk(item,key,depth+1);for(const variant of schemaVariants(s))walk(variant,'',depth+1);};
    walk(def.schema({dimensions:all,catalogue:{candidates:{},rows:[]},actors:{},items:{enabled:true}}),'',0);
  }catch(_){}
  return fields;
}
// `exclusive` (registry / describe()): one list of argument names, or a list of such lists.
const commandExclusive=value=>!Array.isArray(value)?[]:value.every(item=>typeof item==='string')?[value]:value.filter(item=>Array.isArray(item)&&item.every(name=>typeof name==='string'));
// → {title, help, group, rank, refs, actors, toggle, exclusive}: what the registry (its describe() rows from the preview,
// `described`, else its definitions) or the sending mod says about a command.
function commandInfo(name,mods,described) {
  const registry=typeof directorCommands!=='undefined'?directorCommands:null,def=registry?.byName?.[name];
  // `exclusive` comes from the preview's describe() row (context-aware: only groups the schema offers), else the definition.
  const about=(Array.isArray(described)?described:[]).find(row=>row?.name===name),exclusive=commandExclusive(about?about.exclusive:def?.exclusive);
  if(def){
    const group=registry.dimensionGroups?.find(([,items])=>items.some(([key])=>key===def.toggle));
    const groupName=group?(hasHan(group[0])?group[0]:group[1].map(([,label])=>label).join('、')):(globalThis.__dshTavernT?.("stageAssetPackCardUi.3250b11e") ?? "其他演出");
    return {title:hasHan(def.label)?def.label:registry.dimensions?.[def.toggle]||'',help:hasHan(def.help)?def.help:typeof def.summary==='string'?def.summary:'',
      group:groupName,rank:group?registry.dimensionGroups.indexOf(group):100,refs:schemaObject(def.refs)?def.refs:{},actors:commandActorFields(def),toggle:def.toggle,exclusive};
  }
  // A mod command groups by the registry's ownership (describe() `mod`, named by the preview), not by whether its mod
  // also sent a prompt piece; the sending mod only adds its 命令说明.
  const list=Array.isArray(mods)?mods:[],owner=typeof about?.mod?.id==='string'&&about.mod.id?about.mod.id:'';
  const mod=list.find(row=>row.modId===owner)||(!owner?list.filter(row=>String(name).startsWith('mod.'+row.modId+'.')).sort((a,b)=>b.modId.length-a.modId.length)[0]:null);
  const summary=typeof about?.summary==='string'?about.summary:'';
  const modName=typeof about?.mod?.name==='string'&&about.mod.name.trim()?about.mod.name.trim():mod?.modName&&mod.modName!=='模组'?mod.modName:'';
  if(owner||mod)return {title:modName||(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"),help:mod?.commands?.[name]||mod?.commands?.['mod.'+mod.modId+'.'+about?.mod?.commandId]||summary,group:modName?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.c8260c0b", { p0: modName }) : ('模组 · '+modName)):(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"),rank:200,refs:{},actors:new Set(),exclusive};
  return {title:'',help:summary,group:(globalThis.__dshTavernT?.("sidebarStart.1a26edf9") ?? "其他"),rank:300,refs:{},actors:new Set(),exclusive};
}
const countText=(lo,hi)=>lo!==null&&hi!==null?(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.671f3b57", { p0: lo===hi?lo:lo+'–'+hi }) : ((lo===hi?lo:lo+'–'+hi)+' 个')):lo!==null?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.dca28d79", { p0: lo }) : ('≥'+lo+' 个')):hi!==null?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.d0ece87d", { p0: hi }) : ('≤'+hi+' 个')):(globalThis.__dshTavernT?.("stageAssetPackCardUi.3f18f986") ?? "多个");
// The asset kinds a command can take beyond the library's: a figure's outfits (listed with the cast).
const commandKinds={...kinds,outfits:(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装")};
const rangeText=(lo,hi,none)=>lo!==null&&hi!==null?lo+'–'+hi:lo!==null?'≥'+lo:hi!==null?'≤'+hi:none;
// What an argument takes: an asset of a kind (the registry's refs; a field named after its command's dimension when that
// is an asset kind, like an outfit), an actor, a value set, a flag, a number, text, or something else.
function commandArg(name,s,info) {
  const list=s.type==='array'&&schemaObject(s.items),item=list?s.items:s;
  const asset=info.refs?.[name]||(name===info.toggle&&commandKinds[name+'s']?name+'s':'');
  if(asset)return {type:'asset',kind:asset,list};
  if(info.actors?.has(name)||isActorRef(item))return {type:'asset',kind:'figures',actor:true,list};
  const variants=schemaVariants(item);
  if(Object.hasOwn(item,'const')||Array.isArray(item.enum)||variants.length&&!variants.some(variant=>schemaOpList(variant)||schemaOp(variant)))return {type:'set',list};
  const type=Array.isArray(item.type)?item.type.find(value=>value!=='null'):item.type;
  if(type==='boolean')return {type:'flag',list};
  if(type==='integer'||type==='number')return {type:'number',list};
  if(type==='string')return {type:'text',list};
  return {type:'other',list};
}
// The name goes first where the value alone does not say which argument it is: text, numbers, flags, anything else;
// a value set or an asset when the verb takes more than one argument (an asset only when another takes the same kind);
// never when the name repeats a word of the command (weather.set weather, cg.focus.set focus).
function commandArgNamed(op,arg,args) {
  if(arg.type!=='set'&&arg.type!=='asset')return true;
  if(op.split('.').includes(arg.name)||args.length<2)return false;
  return arg.type==='set'||args.filter(other=>other.type==='asset'&&other.kind===arg.kind).length>1;
}
// An asset / actor chip: 「背景 9」 (how many this turn offers), 「人物 · 多个」 for a list; it opens the real options.
function CommandAsset({arg,count,choices}) {
  const label=arg.actor?(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"):commandKinds[arg.kind]||arg.kind;
  const known=choices&&!choices.unread.includes(arg.kind),list=known?choices.byKind[arg.kind]||[]:null;
  const text=label+(list&&!arg.actor?' '+list.length:'')+(arg.list?' · '+count:'');
  if(!list)return h('span',{className:'ap-cmd-asset'},text);
  return h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.3a9b699b", { p0: label }) : (label+' 可选项')),className:'ap-cmd-asset-anchor',limit:280,trigger:({open,toggle})=>h('button',{type:'button',className:'ap-cmd-asset','aria-haspopup':'menu','aria-expanded':open,onClick:toggle},text),
    content:()=>list.length?list.map((value,i)=>h('div',{key:i,role:'menuitem',tabIndex:-1,className:'ap-menu-item ap-cmd-choice'},value)):h('div',{className:'ap-menu-item ap-cmd-choice is-empty'},(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.5cc2c358", { p0: label }) : ('本轮没有可选的'+label)))});
}
// One value set as a segmented chip; an alternative that is an actor reads as an actor chip inside it.
function CommandSet({s,info}) {
  const parts=[];
  const add=item=>{
    if(Object.hasOwn(item,'const'))parts.push(schemaChip(item.const));
    else if(Array.isArray(item.enum))parts.push(...item.enum.map(schemaChip));
    else if(schemaOpList(item))parts.push({word:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.2c099b65", { p0: schemaOpList(item).length }) : ('导演指令 '+schemaOpList(item).length+' 条'))});
    else if(schemaOp(item))parts.push(schemaOpName(item));
    else if(schemaVariants(item).length)schemaVariants(item).forEach(add);
    else{const props=schemaProps(item);parts.push(props.length===1&&(info.actors?.has(props[0][0])||isActorRef(props[0][1]))?{word:(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),actor:true}:{word:commandWord(item)});}
  };
  add(s);
  return h('span',{className:'ap-cmd-set'},parts.map((part,i)=>typeof part==='string'?h('span',{key:i},part):h('span',{key:i,className:part.actor?'is-actor':'is-word'},part.word)));
}
const commandWord=s=>{const type=Array.isArray(s.type)?s.type.find(value=>value!=='null'):s.type;return type==='string'?(globalThis.__dshTavernT?.("dataPicker.f4d3dab8") ?? "文字"):type==='boolean'?'true':type==='integer'||type==='number'?(globalThis.__dshTavernT?.("common.7a4dc825") ?? "数字"):type==='array'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.d46f82fd") ?? "列表"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.539cb3b0") ?? "对象");};
function CommandValue({s,arg,info,choices}) {
  const item=arg.list?s.items:s,count=arg.list?countText(schemaNum(s.minItems),schemaNum(s.maxItems)):'';
  if(arg.type==='asset')return h(CommandAsset,{arg,count,choices});
  if(arg.type==='set')return arg.list?h(React.Fragment,null,h(CommandSet,{s:item,info}),h('span',{className:'ap-cmd-val is-word'},'× '+count)):h(CommandSet,{s,info});
  if(arg.type==='flag')return h('span',{className:'ap-cmd-val'},'true');
  if(arg.type==='number')return h('span',{className:'ap-cmd-val'},rangeText(schemaNum(item.minimum),schemaNum(item.maximum),(globalThis.__dshTavernT?.("common.7a4dc825") ?? "数字")));
  const length=schemaNum(item.maxLength);
  if(arg.type==='text')return h('span',{className:'ap-cmd-val is-word'},arg.list?(globalThis.__dshTavernT?.("stageAssetPackCardUi.04b15451") ?? "文字 × ")+count+(length!==null?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.2eee7050", { p0: length }) : ('，每条 ≤'+length+' 字')):''):length!==null?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.ea8ef743", { p0: length }) : ('≤'+length+' 字')):(globalThis.__dshTavernT?.("dataPicker.f4d3dab8") ?? "文字"));
  return h('span',{className:'ap-cmd-val is-word'},arg.list?(globalThis.__dshTavernT?.("stageAssetPackCardUi.d46f82fd") ?? "列表"):commandWord(item));
}
// A verb's arguments: required first, then the dashed 「可选」 box.
function CommandArgs({op,schema,info,choices}) {
  const required=new Set(Array.isArray(schema.required)?schema.required:[]);
  const args=schemaProps(schema,'op').map(([name,s])=>({name,s,...commandArg(name,s,info)}));
  const one=arg=>{const note=schemaNote(arg.s);
    return h('span',{key:arg.name,className:'ap-cmd-arg',title:arg.name+(note?' — '+note:'')},commandArgNamed(op,arg,args)&&h('code',{className:'ap-cmd-key'},arg.name),h(CommandValue,{s:arg.s,arg,info,choices}));};
  const optional=args.filter(arg=>!required.has(arg.name)),groups=[],seen=new Set();
  for(const arg of optional){if(seen.has(arg.name))continue;const set=info.exclusive.find(names=>names.includes(arg.name));
    const members=set?optional.filter(other=>set.includes(other.name)):[arg];members.forEach(other=>seen.add(other.name));groups.push(members);}
  return h('span',{className:'ap-cmd-args'},args.filter(arg=>required.has(arg.name)).map(one),
    groups.length>0&&h('span',{className:'ap-cmd-optional'},h('span',{className:'ap-cmd-optional-label'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.53e32830") ?? "可选")),
      groups.map((members,i)=>members.length>1?h('span',{key:i,className:'ap-cmd-alt'},members.flatMap((arg,j)=>j?[h('span',{key:'or'+j,className:'ap-cmd-or'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.30f4d7cf") ?? "或")),one(arg)]:[one(arg)])):one(members[0]))));
}
function CommandLine({schema,info,choices}) {
  const op=schemaOpName(schema),verb=op.includes('.')?op.slice(op.lastIndexOf('.')+1):op;
  const hover=[op,info.title].filter(Boolean).join(' · ')+(info.help?'\n'+info.help:'');
  return h('div',{className:'ap-cmd-line'},h('code',{className:'ap-cmd-verb',title:hover,'aria-label':hover},verb),h(CommandArgs,{op,schema,info,choices}));
}
const promptParse=text=>{try{return JSON.parse(text);}catch(_){return undefined;}};
// 「查看原文」: a quiet toggle that sits on the header row of what it switches.
function PromptRawToggle({raw,onChange}) {
  return h('button',{type:'button',className:'ap-schema-toggle','aria-pressed':raw,onClick:e=>{e.stopPropagation();onChange(!raw);}},(globalThis.__dshTavernT?.("stageAssetPackCardUi.46145cd3") ?? "查看原文"));
}
// 导演指令 · 指令参数格式 (`choices`: promptChoices; `described`: the preview's describe() rows); anything not an op schema
// keeps the raw lines.
function PromptOps({items,raw,mods,described,choices}) {
  const ops=items.map(promptParse);
  const lines=h('pre',{className:'ap-prompt-lines'},items.map((item,i)=>h('span',{key:i},item+(i<items.length-1?',':''))));
  if(raw||!ops.length||!ops.every(schemaOp))return lines;
  const groups=new Map();
  for(const schema of ops){const op=schemaOpName(schema),info=commandInfo(op,mods,described),target=op.includes('.')?op.slice(0,op.lastIndexOf('.')):op;
    let group=groups.get(info.group);if(!group)groups.set(info.group,group={rank:info.rank,targets:new Map()});
    let lines=group.targets.get(target);if(!lines)group.targets.set(target,lines=[]);lines.push({schema,info});}
  return h('div',{className:'ap-prompt-groups'},[...groups].sort(([,a],[,b])=>a.rank-b.rank).map(([group,{targets}])=>h('section',{key:group,className:'ap-prompt-group','aria-label':group},
    h('div',{className:'ap-prompt-group-head'},h('span',{className:'ap-prompt-group-name'},group)),
    h('ul',{className:'ap-cmd-rows'},[...targets].map(([target,own])=>h('li',{key:target,className:'ap-cmd-row'},h('code',{className:'ap-cmd-target'},target),
      h('div',{className:'ap-cmd-lines'},own.map(({schema,info})=>h(CommandLine,{key:schemaOpName(schema),schema,info,choices})))))))));
}
// 工具定义: each tool (name, description, parameters) when the tools JSON has that shape, else null (the raw pieces).
function promptToolDefs(row) {
  const tools=Array.isArray(row.tools)?row.tools:promptParse(row.pieces.find(piece=>piece.key==='tools')?.text??'');
  const defs=Array.isArray(tools)?tools.map(tool=>schemaObject(tool?.function)?tool.function:tool):[];
  return defs.length&&defs.every(def=>schemaObject(def)&&typeof def.name==='string'&&schemaObject(def.parameters))?defs:null;
}
// A tool's parameters in the same rows: the tool, then each nested object (`beats[]`), then each list of alternatives
// (`ops[]`: the commands are under 导演指令) — 「a 或 b」.
function toolRows(schema,path,out=[]) {
  out.push({path,schema});
  for(const [name,s] of schemaProps(schema)){
    const item=s.type==='array'&&schemaObject(s.items)?s.items:s,key=name+(item===s?'':'[]');
    if(schemaProps(item).length)toolRows(item,key,out);
    else if(schemaVariants(item).length&&!schemaVariants(item).every(variant=>Array.isArray(variant.enum)||Object.hasOwn(variant,'const')))out.push({path:key,variants:schemaVariants(item)});
  }
  return out;
}
const TOOL_INFO={refs:{},actors:new Set(),exclusive:[]};
function ToolVariant({s}) {
  const ops=schemaOpList(s);
  if(ops)return h('span',{className:'ap-cmd-val is-word'},(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.cb63ac29", { p0: ops.length }) : ('导演指令 '+ops.length+' 条之一')));
  if(schemaOp(s))return h('span',{className:'ap-cmd-arg',title:schemaNote(s)},h('code',{className:'ap-cmd-verb'},schemaOpName(s)),h(CommandArgs,{op:'',schema:s,info:TOOL_INFO}));
  return h('span',{className:'ap-cmd-arg',title:schemaNote(s)},h(CommandValue,{s,arg:commandArg('',s,TOOL_INFO),info:TOOL_INFO}));
}
function PromptTools({row,defs,raw}) {
  if(raw)return h(PromptPieces,{pieces:row.pieces});
  return h('div',{className:'ap-prompt-groups'},defs.map((def,i)=>h('section',{key:i,className:'ap-prompt-group','aria-label':def.name},
    h('div',{className:'ap-prompt-group-head'},h('span',{className:'ap-prompt-group-name'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.6dbfa1d4") ?? "提交工具")),h('code',{className:'ap-schema-name'},def.name),
      typeof def.description==='string'&&def.description&&h(Help,{text:def.description,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: def.name }) : (def.name+' 说明'))})),
    h('ul',{className:'ap-cmd-rows'},toolRows(def.parameters,def.name).map(item=>h('li',{key:item.path,className:'ap-cmd-row'},h('code',{className:'ap-cmd-target'},item.path),
      h('div',{className:'ap-cmd-lines'},h('div',{className:'ap-cmd-line is-bare'},item.variants?h('span',{className:'ap-cmd-args'},h('span',{className:'ap-cmd-alt'},
        item.variants.flatMap((variant,j)=>j?[h('span',{key:'or'+j,className:'ap-cmd-or'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.30f4d7cf") ?? "或")),h(ToolVariant,{key:j,s:variant})]:[h(ToolVariant,{key:j,s:variant})]))):
        h(CommandArgs,{op:'',schema:item.schema,info:TOOL_INFO})))))))));
}
// A piece's text: the op schemas as the command reference, a JSON text structurally, anything else verbatim; `raw`
// always verbatim.
function PromptText({text,items,raw}) {
  const tree=React.useMemo(()=>items||raw?null:promptJson(text),[text,items,raw]);
  if(items)return h(PromptOps,{items,raw});
  return tree?h(PromptJson,{tree}):h('pre',null,text||(globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）"));
}
// where a piece goes, in words, with its one-sentence (?).
const PROMPT_AT={system:(globalThis.__dshTavernT?.("common.1a1f6dff") ?? "系统"),user:(globalThis.__dshTavernT?.("stageAssetPackCardUi.0cfbbe80") ?? "本轮消息"),tools:(globalThis.__dshTavernT?.("common.a72ef18d") ?? "工具")};
const PROMPT_AT_HELP={system:(globalThis.__dshTavernT?.("stageAssetPackCardUi.52795825") ?? "系统：每轮不变的固定说明，放在缓存前缀里，可以命中缓存。"),user:(globalThis.__dshTavernT?.("stageAssetPackCardUi.90238754") ?? "本轮消息：每轮单独发给模型的当轮信息，放在缓存前缀之外，不影响缓存命中。"),
  tools:(globalThis.__dshTavernT?.("stageAssetPackCardUi.193d006e") ?? "工具：模型可以调用的工具和参数格式，每轮不变，放在缓存前缀里。")};
function PromptAt({at}) {
  if(!PROMPT_AT[at])return null;
  return h('span',{className:'ap-prompt-at-tag'},h('span',{className:'ap-prompt-at'},PROMPT_AT[at]),h(Help,{text:PROMPT_AT_HELP[at],label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: PROMPT_AT[at] }) : (PROMPT_AT[at]+' 说明'))}));
}
const promptBytesTitle=piece=>(piece.bytes??promptBytes(piece.text)).toLocaleString('en-US')+' B';
// 素材清单 opened — one region per kind (人物, 背景, 音乐, 音效, 环境音, CG, 模组…), each with its
// name, how many entries, the packs it comes from, its tokens and the 基础设置 「›」 jump to that kind in the 素材库; inside,
// each entry's text exactly as sent, marked with where it goes (system / 用户消息).
// the entries read as a list — the asset's name, its note beside, and its
// variants / outfits as chips with their own note; a run of entries going to the same place (系统 / 本轮消息) starts
// with that tag once. The handle (what the director copies) is only in the raw text: 「查看原文」 on the row's header
// swaps in every entry's text exactly as sent. An entry of another shape (or with nested fields this view does not
// know) stays verbatim.
const promptStr=value=>typeof value==='string'?value:undefined;
const CATALOGUE_FIELDS=new Set(['label','name','ref','id','directorNote','guidance','description','variants','outfits','focus']);
const CATALOGUE_VARIANT_FIELDS=new Set(['key','id','label','name','description','guidance','directorNote']);
function catalogueEntry(value,handle) {
  if(!schemaObject(value))return null;
  const label=promptStr(value.label)??promptStr(value.name),ref=handle??promptStr(value.ref)??promptStr(value.id);
  if(label===undefined&&ref===undefined)return null;
  if(Object.hasOwn(value,'defaultVariant'))return null;
  const table=value.variants;
  if(table!==undefined&&(!schemaObject(table)||Object.keys(table).some(key=>!['default','entries'].includes(key))||typeof table.default!=='string'||!Array.isArray(table.entries)||!table.entries.length||!table.entries.every(item=>schemaObject(item)&&typeof item.id==='string'&&typeof item.name==='string'&&Object.keys(item).every(key=>['id','name'].includes(key)))||new Set(table.entries.map(item=>item.id)).size!==table.entries.length||!table.entries.some(item=>item.id===table.default)))return null;
  if(table!==undefined&&value.outfits!==undefined)return null;
  const list=table?.entries??value.outfits;
  if(value.outfits!==undefined&&!(Array.isArray(value.outfits)&&value.outfits.every(item=>schemaObject(item)&&Object.entries(item).every(([key,field])=>CATALOGUE_VARIANT_FIELDS.has(key)&&typeof field==='string'))))return null;
  if(value.focus!==undefined&&!(Array.isArray(value.focus)&&value.focus.every(item=>schemaObject(item)&&typeof item.key==='string'&&typeof item.label==='string'&&Object.keys(item).every(key=>['key','label'].includes(key)))))return null;
  const extra=Object.entries(value).filter(([key])=>!CATALOGUE_FIELDS.has(key));
  if(extra.some(([,field])=>field&&typeof field==='object'))return null;
  const fallback=table?.default;
  return {label:label??'',ref:ref??'',note:promptStr(value.directorNote)??promptStr(value.guidance)??promptStr(value.description)??'',
    variants:(list||[]).map(item=>{const key=item.key??item.id??'';return {key,label:item.label??item.name??'',note:item.description??item.guidance??item.directorNote??'',fallback:fallback!==undefined&&key===fallback};}),
    extra:[...extra.map(([key,field])=>[key,typeof field==='string'?field:JSON.stringify(field)]),...(value.focus?.length?[[(globalThis.__dshTavernT?.("assetPackCgUi.07bc7861") ?? "构图焦点"),value.focus.map(item=>item.label).join('、')]]:[])]};
}
// An entry text → its entries (one asset, a handle → asset map like the cast, or a list like the contacts), else null.
function catalogueEntries(text) {
  const value=promptParse(text);
  if(Array.isArray(value)){const list=value.map(item=>catalogueEntry(item));return list.length&&list.every(Boolean)?list:null;}
  if(!schemaObject(value))return null;
  if(promptStr(value.ref)!==undefined||promptStr(value.label)!==undefined){const one=catalogueEntry(value);return one?[one]:null;}
  const map=Object.entries(value).map(([key,item])=>catalogueEntry(item,key));
  return map.length&&map.every(Boolean)?map:null;
}
function CatalogueEntry({entry}) {
  return h('li',{className:'ap-pcat-entry'},
    h('div',{className:'ap-pcat-id'},entry.label?h('span',{className:'ap-pcat-label'},entry.label):h('code',{className:'ap-pcat-label'},entry.ref)),
    h('div',{className:'ap-pcat-body'},entry.note&&h('p',{className:'ap-pcat-note'},entry.note),
      entry.variants.length>0&&h('ul',{className:'ap-pcat-variants'},entry.variants.map((item,i)=>h('li',{key:i,className:item.fallback?'is-default':undefined},
        h('span',{className:'ap-schema-chip'},item.key||item.label),item.key&&item.label&&h('span',{className:'ap-pcat-variant-label'},item.label),
        item.fallback&&h('span',{className:'ap-pcat-default','aria-label':(globalThis.__dshTavernT?.("common.c8d09cf9") ?? "默认")},'★'),item.note&&h('span',{className:'ap-pcat-variant-note'},item.note)))),
      entry.extra.map(([key,field])=>h('span',{key,className:'ap-json-pair'},h('span',{className:'ap-json-key'},key),h('span',{className:'ap-json-string'},field)))));
}
// One kind's entries, readable: the place tag (and the piece's name, 常驻人物 / 手机联系人) once per run.
function CatalogueList({pieces}) {
  const items=[];
  pieces.forEach((piece,index)=>{
    const before=pieces[index-1];
    if(!before||before.at!==piece.at||before.name!==piece.name)items.push(h('li',{key:'at'+index,className:'ap-pcat-run'},h(PromptAt,{at:piece.at}),piece.name&&h('span',null,piece.name)));
    const entries=catalogueEntries(piece.text);
    if(entries)entries.forEach((entry,i)=>items.push(h(CatalogueEntry,{key:index+':'+i,entry})));
    else items.push(h('li',{key:index,className:'ap-pcat-entry is-raw'},h(PromptRaw,{text:piece.text})));
  });
  return h('ul',{className:'ap-pcat-list'},items);
}
function PromptCatalogue({ctx,pieces,raw}) {
  const groups=new Map();
  for(const piece of pieces){const kind=catalogueGroup(piece.key);if(!groups.has(kind))groups.set(kind,[]);groups.get(kind).push(piece);}
  const rank=kind=>{const at=KIND_ORDER.indexOf(kind);return at<0?KIND_ORDER.length:at;};
  const count=piece=>/^catalogue\./.test(piece.key)?1:/^actors(\.|$)/.test(piece.key)?(()=>{try{const value=JSON.parse(piece.text);return value&&typeof value==='object'&&!Array.isArray(value)?Object.keys(value).length:1;}catch(_){return 1;}})():0;
  return h('div',{className:'ap-prompt-groups'},[...groups].sort(([a],[b])=>rank(a)-rank(b)).map(([kind,own])=>{
    const name=kinds[kind]||(globalThis.__dshTavernT?.("sidebarStart.1a26edf9") ?? "其他"),total=own.reduce((sum,piece)=>sum+count(piece),0),tokens=promptSum(own),packIds=promptPackIds(ctx,own.map(piece=>({...piece,packKind:piece.packKind||kind}))),sources=packIds.length?promptPackScope(ctx,packIds):null;
    return h('section',{key:kind,className:'ap-prompt-group','aria-label':name},
      h('div',{className:'ap-prompt-group-head'},
        h('span',{className:'ap-prompt-group-name'},name),total>0&&h('span',{className:'ap-prompt-group-count'},total),
        sources&&h('span',{className:'ap-prompt-owner',title:sources.ownersTitle},sources.owners),
        tokens!==null&&h('span',{className:'ap-prompt-tokens'},promptTokenText(tokens)),
        kinds[kind]&&h(StageKindJump,{ctx,kind,label:name,packIds})),
      raw?h('ul',{className:'ap-prompt-raw-list'},own.map((piece,index)=>{const label=[PROMPT_AT[piece.at],piece.name].filter(Boolean).join(' · ');
        return h('li',{key:index},label&&h('span',{className:'ap-prompt-raw-label',title:promptBytesTitle(piece)},label),h(PromptRaw,{text:piece.text}));})):
        h(CatalogueList,{pieces:own}));
  }));
}
// A row's pieces as sent: a run of pieces going to the same place starts with that place (system / 用户消息 / 工具).
// The op schemas show one op per line (the text itself is unchanged: the lines join back into it).
function PromptPieces({pieces,raw}) {
  const many=pieces.length>1;
  const head=(piece,place,name,tokens,end)=>(place||name||tokens!==null||end)&&h('div',{className:'ap-prompt-piece-head'},place,name&&h('span',null,name),
    tokens!==null&&h('span',{className:'ap-prompt-tokens',title:promptBytesTitle(piece)},promptTokenText(tokens)),end&&h('span',{className:'ap-prompt-head-end'},end));
  // the row head carries the row's tokens, so a lone piece has no token line
  // of its own; in a row of several, each piece's head is name · tokens on one line.
  return pieces.map((piece,index)=>{const place=piece.at&&PROMPT_AT[piece.at]&&(index===0||pieces[index-1].at!==piece.at)?h(PromptAt,{at:piece.at}):null,name=many?piece.name:'',tokens=many?piece.tokens??null:null;
    if(piece.items)return h(SchemaPiece,{key:index,piece,head:end=>head(piece,place,name,tokens,end)});
    return h('div',{key:index,className:'ap-prompt-piece'},head(piece,place,name,tokens,null),h(PromptText,{text:piece.text,raw}));});
}
// 指令参数格式: the command reference, with 「查看原文」 at the end of its header line.
function SchemaPiece({piece,head}) {
  const [raw,setRaw]=React.useState(false);
  return h('div',{className:'ap-prompt-piece'},head(h(PromptRawToggle,{raw,onChange:setRaw})),h(PromptOps,{items:piece.items,raw,mods:piece.mods,described:piece.described,choices:piece.choices}));
}
// 模组 opened — a block per mod and kind, in the order sent: 「物品演出 ·
// 命令说明」, 「物品演出 · 候选素材 3」… with its tokens; the label opens that mod's settings. Each text is as sent.
function PromptMods({ctx,row,raw}) {
  const groups=[];
  for(const piece of row.pieces){const last=groups[groups.length-1];if(last&&last.modId===piece.modId&&last.role===piece.role&&last.at===piece.at)last.pieces.push(piece);else groups.push({modId:piece.modId,modName:piece.modName,role:piece.role,at:piece.at,pieces:[piece]});}
  return groups.map((group,index)=>{
    const place=group.at&&(index===0||groups[index-1].at!==group.at)?h(PromptAt,{at:group.at}):null,label=group.pieces[0].name,tokens=promptSum(group.pieces);
    const bytes=group.pieces.reduce((sum,piece)=>sum+(piece.bytes??promptBytes(piece.text)),0);
    return h('div',{key:index,className:'ap-prompt-piece'},
      h('div',{className:'ap-prompt-piece-head'},place,
        ctx.openMod&&group.modId&&group.modId!=='core.items'?h('button',{type:'button',className:'ap-prompt-mod-link',title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.5c4234a8", { p0: group.modName }) : (group.modName+' 设置')),onClick:()=>ctx.openMod(group.modId)},h('span',null,label),h(Glyph,{name:'chevRight'})):h('span',null,label),
        group.pieces.length>1&&h('span',{className:'ap-prompt-group-count'},group.pieces.length),
        tokens!==null&&h('span',{className:'ap-prompt-tokens',title:bytes.toLocaleString('en-US')+' B'},promptTokenText(tokens))),
      group.pieces.map((piece,i)=>h(PromptText,{key:i,text:piece.text,raw})));
  });
}
// 拼接与封装 · 查看原文: each place that has joins, as its outline — the joins verbatim (a new line shows as ↵), every other part as
// ⟨its row⟩ — then the message envelope with its texts as ⟨1⟩, ⟨2⟩….
function PromptFrame({row}) {
  const line=text=>text.split('\n').flatMap((part,i)=>i?[h('span',{key:'n'+i,className:'ap-prompt-newline','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.156ab43e") ?? "换行")},'↵'),'\n',part]:[part]);
  return (row.layout||[]).map((item,index)=>h('div',{key:index,className:'ap-prompt-piece'},
    h('div',{className:'ap-prompt-piece-head'},h(PromptAt,{at:item.at}),item.envelope&&h('span',{title:item.bytes.toLocaleString('en-US')+' B'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.518dd178") ?? "消息封装"))),
    h('pre',{className:'ap-prompt-outline'},item.envelope?item.text:item.segments.map((segment,i)=>segment.slot?h('span',{key:i,className:'ap-prompt-slot'},'⟨'+segment.slot+'⟩'):h(React.Fragment,{key:i},line(segment.text))))));
}
// 拼接与封装 opened — the request as a map: one block per place (系统 /
// 本轮消息 / 工具, or the judge's `POST url`) with its tokens; inside, the parts in the order sent as solid chips (the row's
// name and tokens) and the joins between them (tags, new lines ↵, JSON keys and brackets) as dashed chips — the dashed
// ones are what this row counts; then the message envelope. 「查看原文」 shows the outline with the joins verbatim.
const PROMPT_ENVELOPE_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.4bd13f08") ?? "把本轮消息包成 JSON 消息（role、content、type 和转义）所需的字符。");
function promptJoinText(text) {
  const shown=text.replace(/\n/g,'↵').replace(/\t/g,'⇥').replace(/^ +| +$/g,m=>'␠'.repeat(m.length));
  return shown.length>32?shown.slice(0,31)+'…':shown;
}
function PromptMap({blocks}) {
  return h('div',{className:'ap-prompt-groups'},blocks.map((block,index)=>h('section',{key:index,className:'ap-prompt-group','aria-label':block.envelope?(globalThis.__dshTavernT?.("stageAssetPackCardUi.518dd178") ?? "消息封装"):block.head||PROMPT_AT[block.at]},
    h('div',{className:'ap-prompt-group-head'},
      block.envelope?h('span',{className:'ap-prompt-group-name'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.518dd178") ?? "消息封装")):block.head?h('code',{className:'ap-map-head',title:block.head},block.head):h(PromptAt,{at:block.at}),
      block.envelope&&h(Help,{text:PROMPT_ENVELOPE_HELP,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.d98af019") ?? "消息封装 说明")}),
      Number.isFinite(block.tokens)&&h('span',{className:'ap-prompt-tokens',title:Number.isFinite(block.bytes)?block.bytes.toLocaleString('en-US')+' B':undefined},promptTokenText(block.tokens))),
    block.items&&h('div',{className:'ap-map'},block.items.map((item,i)=>item.join!==undefined?h('code',{key:i,className:'ap-map-join',title:JSON.stringify(item.join)},promptJoinText(item.join)):
      h('span',{key:i,className:'ap-map-part'},item.name,Number.isFinite(item.tokens)&&h('span',{className:'ap-map-tokens'},item.tokens.toLocaleString('en-US'))))))));
}
// 剧情 opened — the reply by paragraph (its number, the speaker's name, the
// text), a JSON object such as the carried state as rows (key | values; a handle reads as its name, the handle is its
// hover), other JSON structurally and prose as it is. 「查看原文」 on the row's header gives every piece as sent.
const promptParagraphs=value=>Array.isArray(value)&&value.length>0&&value.every(item=>schemaObject(item)&&typeof item.text==='string'&&Number.isFinite(item.at))?value:null;
const promptName=(names,value)=>typeof value==='string'&&names&&Object.hasOwn(names,value)?names[value]:null;
function PromptStory({row,raw,names}) {
  if(raw)return h(PromptPieces,{pieces:row.pieces,raw:true});
  return row.pieces.map((piece,index)=>{
    const place=piece.at&&PROMPT_AT[piece.at]&&(index===0||row.pieces[index-1].at!==piece.at)?h(PromptAt,{at:piece.at}):null;
    const value=promptParse(piece.text),paragraphs=promptParagraphs(value),state=!paragraphs&&schemaObject(value)&&promptJson(piece.text);
    return h('div',{key:index,className:'ap-prompt-piece'},
      h('div',{className:'ap-prompt-piece-head'},place,piece.name&&h('span',null,piece.name),paragraphs&&h('span',{className:'ap-prompt-group-count'},paragraphs.length),
        piece.tokens!=null&&h('span',{className:'ap-prompt-tokens',title:promptBytesTitle(piece)},promptTokenText(piece.tokens))),
      paragraphs?h(PromptParagraphs,{paragraphs,names}):state?h(PromptState,{value,names}):h(PromptText,{text:piece.text}));
  });
}
function PromptParagraphs({paragraphs,names}) {
  return h('ol',{className:'ap-story'},paragraphs.map((item,i)=>{
    const actor=typeof item.actor==='string'?item.actor:'',who=actor?promptName(names,actor)||actor:typeof item.speaker==='string'?item.speaker:'';
    return h('li',{key:i},h('span',{className:'ap-story-at'},item.at),h('span',{className:'ap-story-text'},who&&h('b',{title:actor||undefined},who),item.text));
  }));
}
function StateValue({value,names}) {
  if(value===null)return h('span',{className:'ap-cmd-val is-word'},(globalThis.__dshTavernT?.("mvuVariables.82ca4a6b") ?? "空"));
  if(Array.isArray(value))return value.length?h(React.Fragment,null,value.map((item,i)=>h(StateValue,{key:i,value:item,names}))):h('span',{className:'ap-cmd-val is-word'},(globalThis.__dshTavernT?.("common.72077749") ?? "无"));
  if(schemaObject(value)&&!Object.keys(value).length)return h('span',{className:'ap-cmd-val is-word'},(globalThis.__dshTavernT?.("common.72077749") ?? "无"));
  if(schemaObject(value))return h(React.Fragment,null,Object.entries(value).map(([key,item])=>h('span',{key,className:'ap-cmd-arg'},h('code',{className:'ap-cmd-key'},key),h(StateValue,{value:item,names}))));
  const name=promptName(names,value);
  return h('span',{className:'ap-cmd-val'+(name?' is-name':''),title:name?String(value):undefined},name||String(value));
}
function PromptState({value,names}) {
  const nested=item=>schemaObject(item)&&Object.keys(item).length>0&&Object.values(item).every(schemaObject);
  return h('div',{className:'ap-prompt-group'},h('ul',{className:'ap-cmd-rows'},Object.entries(value).map(([key,item])=>h('li',{key,className:'ap-cmd-row'},h('code',{className:'ap-cmd-target'},key),
    h('div',{className:'ap-cmd-lines'},nested(item)?Object.entries(item).map(([inner,v])=>h('div',{key:inner,className:'ap-cmd-line'},
        h('span',{className:'ap-cmd-verb is-name',title:promptName(names,inner)?inner:undefined},promptName(names,inner)||inner),h('span',{className:'ap-cmd-args'},h(StateValue,{value:v,names})))):
      h('div',{className:'ap-cmd-line is-bare'},h('span',{className:'ap-cmd-args'},h(StateValue,{value:item,names}))))))));
}
// 提示词 is a table — the section head, the stage heads and every row share
// one grid (theme.css .ap-prompt-section): name (with its note right after it) | scope (全局 / 本卡 / 本轮, or the packs
// by lamp) | actions (the pencil at the far right). On a narrow pane the scope drops under the name.
// no per-row token count — the opened row shows its pieces' tokens and the
// headings (提示词, 正文模型, 导演) keep the totals.
// the whole row head opens the row — chevron, name, tokens, note, the empty
// space and the scope — with one hover tint; the pencil, reset and (?) stay their own controls (a click on any control,
// or inside a popover portalled out of the head, does not toggle). The chevron button is the row's only Tab stop
// (Enter / Space) and its focus ring is drawn around the whole head. A row may be opened from outside (`open` / `onOpen`: 演出指引's pencil opens 导演指令).
// the pencil (and its reset) sits right after the row's name — 「对白格式 ✎」 —
// then the note; a row without an action shows nothing there. The scope is right-aligned at the row's right edge.
// every row head is one line — name (✎), its tokens, (?), the note, and the
// scope at the right edge; an empty row shows no tokens.
function PromptRow({row,note,help,actions,extra,body,open:shown,onOpen}) {
  const [own,setOwn]=React.useState(false),id=React.useId(),noteId=React.useId(),open=shown??own,setOpen=onOpen||setOwn;
  const tokens=row.pieces.length&&Number.isSafeInteger(row.tokens)?row.tokens:null;
  return h('li',{className:'ap-prompt-row','data-open':open||undefined,'data-row':row.id},
    h('div',{className:'ap-prompt-row-head',onClick:e=>{if(promptHeadClick(e))setOpen(!open);}},
      h('span',{className:'ap-prompt-lead'},
        h('button',{type:'button',className:'ap-prompt-toggle','aria-expanded':open,'aria-controls':id,'aria-describedby':note?noteId:undefined,onClick:()=>setOpen(!open)},h(Glyph,{name:'chevRight'}),h('span',{className:'ap-prompt-name'},row.name)),
        // a quiet pencil on editable rows; generated rows have no action (the 「?」 says so).
        actions?h('span',{className:'ap-prompt-actions'},actions):null,
        Number.isSafeInteger(row.count)&&h('span',{className:'ap-prompt-count'},row.count),
        tokens!==null&&h('span',{className:'ap-prompt-tokens',title:(row.bytes??row.pieces.reduce((sum,piece)=>sum+(piece.bytes??promptBytes(piece.text)),0)).toLocaleString('en-US')+' B'},promptTokenText(tokens)),
        help&&h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: row.name }) : (row.name+' 说明'))}),
        note&&h('span',{className:'ap-prompt-note',id:noteId},note),
        open&&extra?h('span',{className:'ap-prompt-head-end'},extra):null),
      row.owners&&h('span',{className:'ap-prompt-owner',title:row.ownersTitle||row.owners},row.owners)),
    open&&h('div',{id,className:'ap-prompt-body'},body||(row.pieces.length?h(PromptPieces,{pieces:row.pieces}):h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a59a52a4") ?? "不加入内容")}))));
}
// A click on the row head that is not on (or in) another control and not from a portalled popover.
const PROMPT_HEAD_CONTROLS='button,a[href],input,textarea,select,label,[role=button],[role=menu],[role=menuitem],[role=dialog],[role=tooltip],[tabindex]';
function promptHeadClick(e) {
  const target=e.target;
  if(!target||!e.currentTarget.contains(target))return false;
  const control=target.closest?.(PROMPT_HEAD_CONTROLS);
  return !control||!e.currentTarget.contains(control);
}
// a heading's total is a heading count, not a row value — title → count → 「?」,
// left-aligned in the muted heading-count style.
function PromptStage({title,help,tokens,action,children}) {
  return h('div',{className:'ap-prompt-stage'},
    h('h4',{className:'ap-prompt-stage-head'},h('span',{className:'ap-prompt-stage-title'},h('span',null,title),
      tokens!==null&&h('span',{className:'ap-section-meta ap-prompt-tokens'},promptTokenText(tokens)),h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: title }) : (title+' 说明'))}),
      action?h('span',{className:'ap-prompt-actions'},action):null)),
    children);
}
const promptIcon=(icon,label,onClick)=>h(IconButton,{icon,label,onClick});
// A block this page only shows, kept by a setting elsewhere (对话气泡, 舞台模式 › 可用演出, 决策模型): read-only here, with one
// 「去…设置 ›」 link to where it is changed. The only way a 提示词 block points at its setting; a pencil edits in place.
const promptSettingsLink=(name,onClick)=>h(Button,{className:'ap-link ap-prompt-settings-link','aria-label':'去'+name+'设置',onClick},'去'+name+'设置 ›');
// the 说话人名单 snapshot lists the figures foregroundCapabilityEntries recalls
// (recallFigures over the latest reply or opening and the player's message, plus the last judge's picks).
const FIGURE_RECALL_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.db83644a") ?? "只列蓝灯人物，和名字或触发词出现在最近一条回复或玩家消息里（或被决策模型选中）的绿灯人物。");
function StagePrompts({ctx,prompts}) {
  // the Tavern 舞台 tab always supplies the host adapter (stagePrompts); a host
  // without one (offline harnesses, other embeddings) has nothing to show, so the section is left out instead of saying 不可用.
  // folded by default at the end of the page; folded, it reads nothing (no story /
  // director preview), so the view and its reads mount only once the heading opens it.
  const [folded,setFolded]=useStageFold(STAGE_PROMPTS_TITLE,true),opened=React.useRef(false);
  if(!prompts?.usePrompts)return null;
  const onFold=value=>{opened.current=!value;setFolded(value);};
  if(folded)return h(StageSection,{title:STAGE_PROMPTS_TITLE,className:'ap-prompt-section',help:STAGE_PROMPTS_HELP,defaultFolded:true,onFold});
  return h(StagePromptsView,{ctx,prompts,onFold,focusToggle:opened.current});
}
const STAGE_PROMPTS_TITLE=(globalThis.__dshTavernT?.("common.2f0bb123") ?? "提示词"),STAGE_PROMPTS_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.03067900") ?? "按发送顺序原样列出舞台设置加进去的内容，带铅笔的可以修改。");
function StagePromptsView({ctx,prompts,onFold,focusToggle}) {
  const {story,director,refresh}=prompts.usePrompts(),[error,setError]=React.useState(''),[rawRows,setRawRows]=React.useState({});
  const wire=director.result?directorWire(director.result):null;
  const storyRows=storyPromptRows(story,ctx),directorRows=wire?wire.rows:director.result?directorPromptRows(director.result):[];
  // The 演出风格 row always shows (its pencil opens the 素材库); with no style it injects nothing. So does 导演指令,
  // even with every command off. 演出风格's scope is the packs its entries come from (the lead-in is fixed text, not a
  // setting). 导演指令 is 全局 — 舞台模式 › 可用演出, no card chips here.
  const directorShown=promptWithStyles(directorRows).map(row=>({...row,
    ...(row.id==='styles'?promptSources(ctx,row.pieces.filter(piece=>piece.kind==='pack')):row.id==='commands'?{owners:(globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局")}:promptSources(ctx,row.pieces))}));
  const storyTokens=story?promptSum(storyRows):null,directorTokens=directorRows.length?promptSum(directorRows):ctx.active.stage?null:0;
  // 素材与模组初筛 — its own stage after 导演, only while the preview carries `judge` (a provider
  // is set and the judge is on); one row per batch with the body exactly as sent.
  const judge=ctx.active.stage&&director.result?.judge?director.result.judge:null,judgeRows=judgePromptRows(judge),judgeTokens=judge?promptSum(judgeRows)??0:0;
  const storyActions=row=>row.leftover||row.figure==='common-roster'||(!row.figure&&row.id!=='format')?null:row.figure?promptIcon('edit',(globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.21883020", { p0: row.name }) : ('编辑 '+row.name)),()=>{const [packId,figureId]=row.figure.split('/');ctx.openPack(packId,'figures',figureId);}):
    ctx.onDialogue?promptSettingsLink('对话气泡',()=>ctx.onDialogue()):null;
  // 导演指令 and 演出指引 (which follows the commands): the pencil opens 舞台模式 at 可用演出, like 智能判断's.
  const directorActions=row=>row.id==='styles'?h(StageStyleEdit,{ctx,onError:setError}):
    ctx.onCommands&&(row.id==='commands'||row.id==='guidance'&&row.kinds.includes('engine'))?promptIcon('edit',row.id==='commands'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.ad5b289c") ?? "编辑导演指令"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.00c66b2a") ?? "编辑演出指引"),()=>ctx.onCommands()):null;
  // every row with a readable view — 工具定义, 素材清单, 剧情,
  // 拼接与封装, any row holding JSON — has 「查看原文」 on its opened header; rows of prose are already the text as sent.
  const rawOf=row=>!!rawRows[row.id],rawToggle=row=>h(PromptRawToggle,{raw:rawOf(row),onChange:value=>setRawRows(before=>({...before,[row.id]:value}))});
  const readable=row=>row.id==='tool'&&!!promptToolDefs(row)||row.id==='catalogue'&&row.pieces.length>0||row.id==='frame'&&!!row.overview||row.pieces.some(piece=>!piece.items&&promptJson(piece.text));
  const names=React.useMemo(()=>wire?promptHandleNames(wire.rows.flatMap(row=>row.pieces)):{},[director.result]);
  const directorExtra=row=>readable(row)?rawToggle(row):null;
  const directorBody=row=>row.id==='tool'&&promptToolDefs(row)?h(PromptTools,{row,defs:promptToolDefs(row),raw:rawOf(row)}):row.id==='catalogue'?h(PromptCatalogue,{ctx,pieces:row.pieces,raw:rawOf(row)}):
    row.id==='mods'?h(PromptMods,{ctx,row,raw:rawOf(row)}):row.id==='styles'?h(PromptStyles,{ctx,row}):row.id==='story'?h(PromptStory,{row,raw:rawOf(row),names}):
    row.id==='frame'&&row.overview?(rawOf(row)?h(PromptFrame,{row}):h(PromptMap,{blocks:row.overview})):row.pieces.length?h(PromptPieces,{pieces:row.pieces,raw:rawOf(row)}):null;
  const body=!ctx.active.stage?h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.4ef16f10") ?? "舞台模式关闭，导演不运行"),icon:'off'}):
    director.error?h(ErrorBox,{error:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.3e8b4a8f", { p0: director.error }) : ('读取导演提示词失败（'+director.error+'）')),reload:refresh}):
    !director.result?h(Loading,{shape:'fields',count:4}):
    h(React.Fragment,null,h('ul',{className:'ap-prompt-rows','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.4ea40eab") ?? "导演提示词")},directorShown.map(row=>h(PromptRow,{key:row.id,row,
        actions:directorActions(row),extra:directorExtra(row),body:directorBody(row)}))),
      !directorRows.length&&h(EmptyState,{compact:true,noun:(globalThis.__dshTavernT?.("common.a0d95bc3") ?? "正文")}));
  // no combined total — 正文 / 导演 / 判断 are separate requests; each model shows its own.
  return h(StageSection,{title:STAGE_PROMPTS_TITLE,className:'ap-prompt-section',help:STAGE_PROMPTS_HELP,defaultFolded:true,onFold,focusToggle,
      action:h(IconButton,{icon:'refresh',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.7648f7b1") ?? "重新读取提示词"),disabled:director.loading,onClick:refresh})},
    h(PromptStage,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.ce8b98cf") ?? "正文模型"),tokens:storyTokens,help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.d4d522ff") ?? "这里只列正文实际使用的舞台能力快照，会话开始和压缩后首轮更新，其余回合保持不变。")},
      !story?h(Loading,{shape:'fields',count:4}):!storyRows.length?h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a5c0070a") ?? "对话气泡关闭，不加入内容"),icon:'off'}):
      h('ul',{className:'ap-prompt-rows','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.39a7c0aa") ?? "正文模型提示词")},storyRows.map(row=>h(PromptRow,{key:row.id,row,
        note:row.leftover?(globalThis.__dshTavernT?.("stageAssetPackCardUi.735e9a6c") ?? "旧条目"):null,help:row.figure&&row.recalled&&!row.leftover?FIGURE_RECALL_HELP:undefined,actions:storyActions(row)})))),
    h(PromptStage,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.c155f01d") ?? "导演模型"),tokens:ctx.active.stage?directorTokens:null,help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.0ae27688") ?? "正文写完后发给导演的全部内容，导演按它安排背景、人物、BGM 和演出。")},body),
    // the judge request in three rows (剧情 / 待判断素材 / 拼接与封装), its
    // pencil on the stage head.
    judge&&h(PromptStage,{title:(globalThis.__dshTavernT?.("assetCatalogue.40d96917") ?? "决策模型"),tokens:judgeTokens,help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.fe9e87bf") ?? "导演选用素材前，决策模型会根据本轮剧情，从触发词未命中的绿灯素材中补选候选项。以下是实际发送的请求。"),
        action:ctx.onJudge&&promptIcon('edit',(globalThis.__dshTavernT?.("stageAssetPackCardUi.20c0f957") ?? "编辑判断模型"),()=>ctx.onJudge())},
      judgeRows.length?h('ul',{className:'ap-prompt-rows','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.94a071ea") ?? "决策模型请求")},judgeRows.map(row=>h(PromptRow,{key:row.id,row,note:row.note,
        extra:row.pieces.length&&row.pieces[0].key!=='judge-body'?rawToggle(row):null,body:h(JudgePromptBody,{row,rows:judgeRows,raw:rawOf(row)})}))):
      h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.025fb2c2") ?? "本轮没有要判断的素材")})),
    error&&h('p',{className:'ap-alert',role:'alert'},error));
}

// 舞台设置 › 素材包 — right after a pack's name, tiny previews of what it
// holds, in a fixed order: 人物 (one face per figure: its default outfit's 平和 avatar; a figure without one is skipped,
// never a placeholder) → pictures (背景 / CG / 物品, overlapping tighter the more there are) → one small icon per audio
// kind present (音乐 / 音效 / 环境音 / 配音) → one icon each for 舞台皮肤 / 滤镜 / 演出 / 演出风格 / 模组. No counts, no
// labels; the strip clips (with a fade) instead of wrapping. At most PV_MAX pictures per row.
// Caching, so a second open costs nothing:
//  - the per-pack list is derived once per pack revision (the snapshot's own `revision`; a pack edit, install or
//    reinstall brings a new one, a deleted pack's entry simply ages out of the bounded map);
//  - each picture is a tiny WebP (≈48 px, made once from the leased original off the main thread: createImageBitmap
//    → OffscreenCanvas), kept in memory and in localStorage keyed by the blob's content hash (+ crop and shape) —
//    content-addressed, so it never goes stale and needs no invalidation. A warm open reads it synchronously: no
//    lease RPC, no media request, no full-size decode. Lease URLs carry a one-off ticket, so the HTTP cache cannot
//    serve a later lease of the same blob; this layer is what makes repeat opens free.
const PV_MAX=8,PV_FACES_WITH_PICTURES=5,PV_PREFIX='dsh-tavern:pack-tiny:v1:',PV_INDEX='dsh-tavern:pack-tiny-index:v2',PV_INDEX_V1='dsh-tavern:pack-tiny-index:v1',PV_STORE_MAX=480,PV_STORE_CHARS=900000;
const PV_SIZES={face:[48,48],wide:[66,44],item:[48,48]},PV_PICTURE_KINDS=['backgrounds','cg','props'];
const PV_AUDIO=['music','sfx','ambience'],PV_OTHER=['skins','looks','performances','directions','widgets'];
const pvLists=new Map();
// The default outfit (first enabled, else first) and its calm avatar only; another outfit or state never stands in.
function pvFace(figure,sprites){
  const outfits=figure?.outfits||[],outfit=outfits.find(o=>o.enabled)||outfits[0];if(!outfit)return null;
  const view={...figure,enabled:true,outfits:outfits.map(o=>o===outfit?{...o,enabled:true}:o)};
  const avatar=selectFigureAvatar(view,sprites||{},{outfitKey:outfit.key,emotion:'calm'});
  return avatar?.hash&&avatar.stateId==='calm'&&avatar.outfitKey===outfit.key?{hash:avatar.hash,crop:avatar.crop||null,shape:'face'}:null;
}
const pvPictureHash=asset=>asset.variants?asset.variants.entries.find(row=>row.id===asset.variants.default)?.content.media:asset.media;
function buildPackPreview(pack){
  const manifest=pack.manifest||{},assets=manifest.assets||[],has=kind=>assets.some(a=>a.kind===kind);
  const faces=(manifest.figures||[]).map(id=>{const figure=pack.figures?.[id],face=figure&&pvFace(figure,pack.sprites);return face&&{key:'f:'+id,...face};}).filter(Boolean);
  // Pictures: enabled first, the three kinds interleaved so a pack of many backgrounds still shows its CG / items.
  const pools=PV_PICTURE_KINDS.map(kind=>assets.filter(a=>a.kind===kind&&pvPictureHash(a)).sort((a,b)=>(b.enabled!==false)-(a.enabled!==false))
    .map(a=>({key:kind+':'+a.id,hash:pvPictureHash(a),crop:null,shape:kind==='props'?'item':'wide'})));
  const pictures=[];for(let i=0;pictures.length<PV_MAX&&pools.some(p=>i<p.length);i++)for(const p of pools)if(i<p.length&&pictures.length<PV_MAX)pictures.push(p[i]);
  const shownFaces=faces.slice(0,pictures.length?PV_FACES_WITH_PICTURES:PV_MAX),shownPictures=pictures.slice(0,PV_MAX-shownFaces.length);
  const voices=Object.keys(manifest.voiceLibrary?.voices||{}).length>0;
  const icons=[...PV_AUDIO.filter(has),...(voices?['voice']:[]),...PV_OTHER.filter(has)];
  const names=[...((manifest.figures||[]).length?['figures']:[]),...PV_PICTURE_KINDS.filter(has),...icons].map(k=>k==='voice'?(globalThis.__dshTavernT?.("common.0f10bb37") ?? "配音"):kinds[k]);
  return {faces:shownFaces,pictures:shownPictures,icons,names};
}
function packPreview(pack){
  const id=pack?.manifest?.id;if(!id)return null;
  const hit=pvLists.get(id);
  if(hit&&(hit.pack===pack||(pack.revision&&hit.revision===pack.revision)))return hit.value;
  const value=buildPackPreview(pack);
  if(!hit&&pvLists.size>=128)pvLists.delete(pvLists.keys().next().value);
  pvLists.set(id,{pack,revision:pack.revision,value});
  return value;
}
// ---- tiny pictures (content-addressed) ----
const pvMemory=new Map(),pvFailed=new Set(),pvPending=new Set(),pvListeners=new Map(),pvQueue=[];
let pvActive=0,pvIndexCache=null;
const pvKey=item=>item.hash+'|'+item.shape+(item.crop?'|'+[item.crop.x,item.crop.y,item.crop.w,item.crop.h].map(n=>Math.round(n*1e4)).join(','):'');
function pvStore(){try{return typeof localStorage==='undefined'?null:localStorage;}catch(_){return null;}}
// The stored tiny pictures are an LRU bounded twice: ≤ PV_STORE_MAX entries and ≤ PV_STORE_CHARS characters in total
// (localStorage counts UTF-16, so ≈ 1.8 MB), far under the origin quota. The index ([key, length] oldest first) lives
// in memory; a read moves its key to the end, and the next save writes the order back.
function pvPeek(key){
  const known=pvMemory.get(key);if(known)return known;
  const store=pvStore();let url=null;try{url=store?.getItem(PV_PREFIX+key)||null;}catch(_){}
  if(url){pvMemory.set(key,url);const index=pvIndex(store),at=index.findIndex(row=>row[0]===key);if(at>=0&&at<index.length-1)index.push(...index.splice(at,1));}
  return url;
}
function pvIndex(store){
  if(pvIndexCache)return pvIndexCache;
  let rows=[];
  try{const value=JSON.parse(store.getItem(PV_INDEX)||'null');
    if(Array.isArray(value))rows=value.filter(row=>Array.isArray(row)&&typeof row[0]==='string'&&row[1]>0);
    else{const old=JSON.parse(store.getItem(PV_INDEX_V1)||'[]');if(Array.isArray(old))rows=old.map(key=>[key,(store.getItem(PV_PREFIX+key)||'').length]).filter(row=>row[1]>0);store.removeItem?.(PV_INDEX_V1);}}
  catch(_){rows=[];}
  return pvIndexCache=rows;
}
function pvSave(key,url){
  pvMemory.set(key,url);
  const store=pvStore();if(!store||url.length>PV_STORE_CHARS/64)return;
  const index=pvIndex(store),drop=row=>{try{store.removeItem(PV_PREFIX+row[0]);}catch(_){}};
  const at=index.findIndex(row=>row[0]===key);if(at>=0)index.splice(at,1);
  let chars=index.reduce((sum,row)=>sum+row[1],0)+url.length;
  while(index.length&&(index.length>=PV_STORE_MAX||chars>PV_STORE_CHARS)){const row=index.shift();chars-=row[1];drop(row);}
  for(let attempt=0;attempt<2;attempt++){
    try{store.setItem(PV_PREFIX+key,url);index.push([key,url.length]);store.setItem(PV_INDEX,JSON.stringify(index));return;}
    catch(_){for(const row of index.splice(0,Math.max(32,index.length>>2)))drop(row);}
  }
}function pvListen(key,fn){let set=pvListeners.get(key);if(!set){set=new Set();pvListeners.set(key,set);}set.add(fn);return()=>{set.delete(fn);if(!set.size&&pvListeners.get(key)===set)pvListeners.delete(key);};}
function pvNotify(key){for(const fn of [...(pvListeners.get(key)||[])])fn();}
const pvCan=()=>typeof createImageBitmap==='function'&&typeof OffscreenCanvas==='function'&&typeof fetch==='function'&&typeof FileReader==='function';
const pvIdle=()=>new Promise(resolve=>typeof requestIdleCallback==='function'?requestIdleCallback(()=>resolve(),{timeout:500}):setTimeout(resolve,16));
function pvRequest(binding,packId,item){
  const key=pvKey(item);
  if(pvMemory.has(key)||pvFailed.has(key)||pvPending.has(key))return;
  if(!pvCan()||!binding?.previewMedia){pvFailed.add(key);pvNotify(key);return;}
  pvPending.add(key);pvQueue.push({binding,packId,item,key});pvPump();
}
// Two at a time, each started in idle time, so a cold open never competes with the panel's own first paint.
function pvPump(){
  while(pvActive<2&&pvQueue.length){
    const job=pvQueue.shift();pvActive++;
    pvIdle().then(()=>pvMake(job)).then(url=>pvSave(job.key,url),()=>pvFailed.add(job.key))
      .finally(()=>{pvPending.delete(job.key);pvActive--;pvNotify(job.key);pvPump();});
  }
}
async function pvMake({binding,packId,item}){
  const media=await holdMedia(binding,packId,item.hash);let source;
  try{const response=await fetch(media.url,{credentials:'same-origin'});if(!response.ok)throw new Error('HTTP '+response.status);source=await createImageBitmap(await response.blob());}
  finally{media.release();}
  let small=null;
  try{
    const [W,H]=PV_SIZES[item.shape],c=item.crop||{x:0,y:0,w:1,h:1},iw=source.width,ih=source.height;
    let sx=Math.max(0,iw*c.x),sy=Math.max(0,ih*c.y),sw=Math.min(iw-sx,iw*c.w),sh=Math.min(ih-sy,ih*c.h),dw=W,dh=H;
    if(!(sw>=1&&sh>=1))throw new Error('empty picture');
    if(item.shape==='item'){const s=Math.min(W/sw,H/sh);dw=Math.max(1,Math.round(sw*s));dh=Math.max(1,Math.round(sh*s));}
    else if(sw/sh>W/H){const w=sh*W/H;sx+=(sw-w)/2;sw=w;}else{const hh=sw*H/W;sy+=item.shape==='face'?0:(sh-hh)/2;sh=hh;}
    small=await createImageBitmap(source,Math.round(sx),Math.round(sy),Math.max(1,Math.round(sw)),Math.max(1,Math.round(sh)),{resizeWidth:dw,resizeHeight:dh,resizeQuality:'high'});
    const canvas=new OffscreenCanvas(W,H);canvas.getContext('2d').drawImage(small,Math.round((W-dw)/2),Math.round((H-dh)/2));
    const blob=await canvas.convertToBlob({type:'image/webp',quality:.82});
    return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
  }finally{source.close?.();small?.close?.();}
}
// One shared IntersectionObserver (start making a row's pictures once it nears view) and one shared ResizeObserver
// (mark a strip that overflows, so only then does its end fade).
let pvSeenObserver=null,pvClipObserver=null;const pvSeenCalls=new WeakMap();
function pvWatch(node,fn){
  if(typeof IntersectionObserver==='undefined'){fn();return()=>{};}
  if(!pvSeenObserver)pvSeenObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){const call=pvSeenCalls.get(entry.target);pvSeenCalls.delete(entry.target);pvSeenObserver.unobserve(entry.target);call?.();}},{rootMargin:'240px'});
  pvSeenCalls.set(node,fn);pvSeenObserver.observe(node);
  return()=>{pvSeenCalls.delete(node);pvSeenObserver.unobserve(node);};
}
function pvClip(node){
  if(typeof ResizeObserver==='undefined')return()=>{};
  if(!pvClipObserver)pvClipObserver=new ResizeObserver(entries=>{for(const {target} of entries){if(target.scrollWidth>target.clientWidth+1)target.setAttribute('data-clipped','');else target.removeAttribute('data-clipped');}});
  pvClipObserver.observe(node);
  return()=>pvClipObserver.unobserve(node);
}
// Overlap as a share of a tile's own width: 1 whole, 2 slightly, up to ~60% at the cap.
const pvOverlap=count=>count<=1?0:Math.min(.6,.1+.065*count).toFixed(3);
function PreviewTile({binding,packId,item,seen}) {
  const key=pvKey(item),[url,setUrl]=React.useState(()=>pvPeek(key)),[failed,setFailed]=React.useState(()=>pvFailed.has(key));
  React.useEffect(()=>{const sync=()=>{setUrl(pvPeek(key));setFailed(pvFailed.has(key));};sync();return pvListen(key,sync);},[key]);
  React.useEffect(()=>{if(seen&&!url&&!failed)pvRequest(binding,packId,item);},[key,seen,url,failed,binding,packId]);
  if(failed&&!url)return null;
  return h('span',{className:'ap-pv-tile is-'+item.shape,'data-empty':url?undefined:true},url&&h('img',{src:url,alt:'',decoding:'async',loading:'lazy',draggable:false}));
}
function PreviewIcon({kind}) {
  return h('svg',{className:'ap-pv-icon',width:14,height:14,viewBox:'0 0 16 16',fill:'none','aria-hidden':true},
    h('path',{d:kind==='voice'?glyphs.mic:kindGlyphs[kind],stroke:'currentColor',strokeWidth:1.3,strokeLinecap:'round',strokeLinejoin:'round'}));
}
// a list row is a summary. Its pictures and kind icons come with it (summaryPreview);
// faces need the figures, so a row with figures whose full document the page does not hold (detail, the lit packs) reads it
// once the row is seen (one read per pack, kept by revision in the transport).
function summaryPreview(row){
  const counts=row.counts||{},has=kind=>counts[kind]>0;
  const pictures=(row.pictures||[]).slice(0,PV_MAX).map(p=>({key:p.kind+':'+p.id,hash:p.hash,crop:null,shape:p.kind==='props'?'item':'wide'}));
  const icons=[...PV_AUDIO.filter(has),...(row.voices>0?['voice']:[]),...PV_OTHER.filter(has)];
  const names=[...(has('figures')?['figures']:[]),...PV_PICTURE_KINDS.filter(has),...icons].map(k=>k==='voice'?(globalThis.__dshTavernT?.("common.0f10bb37") ?? "配音"):kinds[k]);
  return {faces:[],pictures,icons,names};
}
function PackPreviews({binding,pack:row,detail}) {
  const [read,setRead]=React.useState(null),pack=detail||(row?.summary?read?.revision===row.revision?read:null:row);
  const preview=pack?packPreview(pack):row?.manifest?.id?summaryPreview(row):null,ref=React.useRef(null),[seen,setSeen]=React.useState(false),packId=row?.manifest?.id;
  React.useEffect(()=>{if(!seen||pack||!row?.summary||!(row.counts?.figures>0)||!binding?.service)return;let live=true;
    loadPackDetail(binding,row).then(full=>{if(live)setRead(full);},()=>{});return()=>{live=false;};},[seen,!!pack,packId,row?.revision]);
  React.useEffect(()=>{const node=ref.current;if(!node)return;const stopSeen=seen?null:pvWatch(node,()=>setSeen(true)),stopClip=pvClip(node);return()=>{stopSeen?.();stopClip();};},[seen,!!preview]);
  if(!preview||!preview.faces.length&&!preview.pictures.length&&!preview.icons.length)return null;
  const label=preview.names.join('、'),group=(name,items)=>items.length>0&&h('span',{className:'ap-pv-group is-'+name,style:{'--ap-pv-f':pvOverlap(items.length)}},
    items.map(item=>h(PreviewTile,{key:item.key,binding,packId,item,seen})));
  return h('span',{ref,className:'ap-pack-previews',role:'img','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.a11b36db", { p0: label }) : ('包含'+label)),title:label},
    group('faces',preview.faces),group('pictures',preview.pictures),
    preview.icons.length>0&&h('span',{className:'ap-pv-group is-icons'},preview.icons.map(kind=>h(PreviewIcon,{key:kind,kind}))));
}
