// 舞台设置 — per-card page of the 「Tavern 舞台」 tab. Every control saves through one serial CAS queue.
const STAGE_RETURN_KEY='dsh:settings-return', STAGE_TAB='dsh-tavern:bubbles';
const STAGE_ICONS={dialogue:'bubble',voice:'voice',stage:'stage'};
const VOICE_LANGUAGES=[['ja',(globalThis.__dshTavernT?.("common.cb145f80") ?? "日语")],['zh',(globalThis.__dshTavernT?.("common.7be2d2d2") ?? "中文")],['en',(globalThis.__dshTavernT?.("common.e2c72f15") ?? "英语")]];

// ---------- Pure helpers (tests/card-stage-switch-ui.test.mjs) ----------
const STAGE_SWITCH_DEFAULTS={dialogue:false,voice:true,stage:false,music:true,sfx:true,ambience:true,items:true,performance:true};
const STAGE_DECLARED=['dialogue','stage'];
function stageDeclared(stored,key) {
  if(stored?.enabled===undefined&&stored?.dialogue===undefined&&stored?.stage===undefined)return undefined;
  return cardStageMode(stored)[key]?'on':'off';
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
function stageActive(prefs) { const dialogue=prefs.dialogue!==false; return {dialogue,voice:dialogue&&!!prefs.voice,stage:dialogue&&!!prefs.stage}; }
function stageDeclarePatch(stored,changes) {
  const clear={enabled:undefined,dialogue:undefined,stage:undefined};
  if(Object.values(changes).includes(undefined))return clear;
  let dialogue=changes.stage==='on'?'on':changes.dialogue??stageDeclared(stored,'dialogue'),stage=changes.stage??stageDeclared(stored,'stage');
  dialogue??=stage;stage??=dialogue;
  return dialogue==='on'&&stage==='off'?{...clear,dialogue:true,stage:false}:{...clear,enabled:dialogue==='on'};
}
function stageSwitchPatch(ext,changes) {
  const stored=ext?.stage||{},next={...(stored.switches||{})},declared={};
  for(const [key,value] of Object.entries(changes))(STAGE_DECLARED.includes(key)?declared:next)[key]=value;
  for(const key of Object.keys(next))if(next[key]===undefined||STAGE_DECLARED.includes(key))delete next[key];
  return stagePatch(ext,{switches:Object.keys(next).length?next:undefined,...(Object.keys(declared).length?stageDeclarePatch(stored,declared):{})});
}
function stagePatch(ext,changes) {
  const next={...(ext?.stage||{}),...changes};
  for(const key of Object.keys(next))if(next[key]===undefined)delete next[key];
  return {stage:next};
}
function stageEnable(key,active,prefs) { return Object.fromEntries(stageMissing(key,active).filter(k=>STAGE_DECLARED.includes(k)||prefs[k]!==true).map(k=>[k,'on'])); }
// cards select packs; figure policy is authored in the library.
function emptyExtension() { return {schemaVersion:1,assetBindings:{boundPackIds:[]}}; }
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
function writeStageReturn(storage,{label,payload},now=Date.now()) {
  try { storage?.setItem(STAGE_RETURN_KEY,JSON.stringify({toTab:STAGE_TAB,label,payload,createdAt:now})); return true; } catch(_) { return false; }
}
// ---------- Panel ----------
function StagePanel({binding,sessionId,cardPath,cardName,loading,nav,prompts}) {
  const [available,setAvailable]=React.useState(true),[view,setView]=React.useState('page'),[engineFocus,setEngineFocus]=React.useState(null);
  React.useEffect(()=>{setAvailable(true);return binding?.onUnavailable?.(()=>setAvailable(false));},[binding]);
  const ready=available&&binding?.service?.apiVersion===2, name=cardName||cardPath&&cardPath.split(/[\\/]/).pop().replace(/\.[^.]+$/,'');
  const engineReturn=React.useRef(false),takeEngineFocus=()=>{const value=engineReturn.current;engineReturn.current=false;return value;};
  const openEngine=focus=>{setEngineFocus(focus);setView('engine');};
  if(view==='engine')return h('div',{className:'ap-ui ap-stage'},
    h(EnginePage,{binding,focus:engineFocus,onBack:()=>{engineReturn.current=!engineFocus;setView('page');}}));
  return h('div',{className:'ap-ui ap-stage'},
    h('h2',{className:'ap-sr-only'},(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置")),
    loading?h(Loading,{shape:'fields'}):
    !cardPath?h('div',{className:'ap-stage-nocard'},h(EmptyState,{text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.0922b532") ?? "未打开人物卡"),icon:h(Glyph,{name:'card'})}),
      nav?.openTab&&h(Button,{className:'ap-manage',onClick:()=>nav.openTab('dsh-tavern:cards')},(globalThis.__dshTavernT?.("stageAssetPackCardUi.15b96440") ?? "打开人物卡库"))):
    h(StagePage,{key:cardPath,binding,ready,sessionId,path:cardPath,cardName:name,nav,prompts,onEngine:()=>openEngine(null),takeEngineFocus,onJudge:()=>openEngine('judge'),onCommands:()=>openEngine('commands')}));
}

// Serial CAS writer sharing one queue for card patches, global layers, and pack mutations.
function useStageWriter(binding,path,state,sessionId) {
  const store=React.useRef(null),queue=React.useRef(Promise.resolve()),[,bump]=React.useState(0),[status,setStatus]=React.useState('idle');
  if(state.value&&store.current?.loadedFrom!==state.value)store.current={loadedFrom:state.value,server:state.value.card,engine:state.value.engine,reading:state.value.reading,autoCast:state.value.autoCast,pending:[],layers:[],rows:state.value.packs.filter(p=>!p.error),
    packs:new Map(),asked:new Map()};
  const s=store.current,render=()=>bump(n=>n+1);
  const conflict=e=>e?.code==='REVISION_CONFLICT'||/REVISION_CONFLICT|Card changed/i.test(String(e?.message||''));
  const apply=(base,fn)=>({...base,...fn(base)});
  const layered=(kind,base,merge)=>base&&s.layers.some(layer=>layer.kind===kind)?{...base,values:s.layers.reduce((values,layer)=>layer.kind===kind?merge(values,layer.patch):values,base.values??base)}:base;
  const mergeValues=(values,patch)=>({...values,...patch});
  const mergeEngine=(values,patch)=>{const next={...values,...patch};for(const key of ['dimensions','actionCaps','stageToggles'])if(key in patch)next[key]={...values[key],...patch[key]};return next;};
  const mergeReading=(reading,patch)=>({...reading,...patch,...(patch.narrator?{narrator:{...reading.narrator,...patch.narrator}}:{})});
  function writeLayer(kind,patch,job){
    const layer={kind,patch};s.layers.push(layer);render();
    const done=enqueue(job).finally(()=>{s.layers=s.layers.filter(item=>item!==layer);render();});
    done.catch(()=>{});return done;
  }
  function saveGlobalLayer(kind,patch,saveRpc,getRpc){
    return writeLayer(kind,patch,async()=>{
      const save=current=>binding.rpc(saveRpc,{expectedRevision:current.revision,patch});
      try{s[kind]=await save(s[kind]);}catch(e){if(!conflict(e))throw e;s[kind]=await save(await binding.rpc(getRpc));}
      render();return s[kind];
    });
  }
  async function refetchCard(){const fresh=await binding.rpc('getCardAssetBindings',{path,metadataOnly:true});s.server={...s.server,...fresh};render();return fresh;}
  async function refetchRows(){const list=await loadPackRows(binding);s.rows=list.filter(p=>!p.error);render();return list;}
  async function ensureDetails(){
    if(!s)return;const rows=stageDetailRows(s.rows,binding.globalEnabledPackIds||[],(s.server.extension||emptyExtension()).assetBindings.boundPackIds)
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
  function enqueue(job,quiet=false){
    const run=queue.current.then(async()=>{setStatus('saving');const result=await job();setStatus('saved');return result;});
    queue.current=run.catch(e=>{setStatus(quiet?'idle':{error:errorText(e)});return refetchCard().catch(()=>{});});
    return run;
  }
  return {status,
    get engine(){return s&&layered('engine',s.engine,mergeEngine);},
    global(patch,key='stageToggles'){return saveGlobalLayer('engine',{[key]:patch},'saveAssetEngineSettings','getAssetEngineSettings');},
    get autoCast(){return s&&layered('autoCast',s.autoCast,mergeValues);},
    autoCastGlobal(patch){return saveGlobalLayer('autoCast',patch,'saveAutoCastSettings','getAutoCastSettings');},
    get reading(){return s?.reading&&s.layers.some(layer=>layer.kind==='reading')?s.layers.reduce((reading,layer)=>layer.kind==='reading'?mergeReading(reading,layer.patch):reading,s.reading):s?.reading;},
    setReading(patch){
      return writeLayer('reading',patch,async()=>{
        if(!binding.tts)throw new Error((globalThis.__dshTavernT?.("assetPackVoiceUi.69ae3e28") ?? "配音插件未启用"));
        s.reading=await binding.tts.call('setReading',patch);render();return s.reading;
      });
    },
    get extension(){if(!s)return null;const base=s.server.extension;return s.pending.length?s.pending.reduce(apply,base||emptyExtension()):base||null;},
    get revision(){return s?.server.revision;},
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
    cardOp(fn,{retry=()=>true}={}){
      return enqueue(async()=>{
        let result;
        try{result=await fn(s.server.revision);}
        catch(e){if(!conflict(e)||!retry(e))throw e;await refetchCard();result=await fn(s.server.revision);}
        await refetchCard();return result;
      });
    },
    packOp(packId,fn,{quiet=false}={}){
      return enqueue(async()=>{
        const attempt=async()=>{let snapshot=s.packs.get(packId);if(!snapshot){snapshot=await binding.service.getPackSnapshot({packId});s.packs.set(packId,snapshot);}const result=await fn(snapshot);if(result?.status==='removed'){s.packs.delete(packId);s.asked.delete(packId);await refetchCard();await refetchRows();render();}else if(result?.snapshot){s.packs.set(packId,result.snapshot);s.asked.set(packId,result.snapshot.revision);render();void refetchRows().catch(()=>{});}return result;};
        try{return await attempt();}catch(e){if(!conflict(e))throw e;s.packs.set(packId,await binding.service.getPackSnapshot({packId}));return attempt();}
      },quiet);
    },
    reload:async()=>{await refetchCard();await refetchPacks();}};
}

function StagePage({binding,ready,sessionId,path,cardName,nav,prompts,onEngine,takeEngineFocus,onJudge,onCommands}) {
  const state=useLoad(binding,async()=>{
    const card=binding.rpc('getCardAssetBindings',{path,metadataOnly:true});
    if(!ready)return {card:await card,packs:[],engine:null,reading:null,autoCast:null};
    const [loaded,packs,engine,reading,autoCast]=await Promise.all([card,loadPackRows(binding),binding.rpc('getAssetEngineSettings').catch(()=>null),binding.tts?binding.tts.call('reading').catch(()=>null):null,binding.rpc('getAutoCastSettings').catch(()=>null),binding.loadSettings?.()]);
    return {card:loaded,packs,engine,reading,autoCast};
  },[path,ready]);
  const writer=useStageWriter(binding,path,state,sessionId);
  React.useEffect(()=>{void writer.ensureDetails().catch(()=>{});});
  const [confirm,setConfirm]=React.useState(null),[layer,setLayer]=React.useState(null),[packModal,setPackModal]=React.useState(null);
  const [sub,setSub]=React.useState(null),[wizard,setWizard]=React.useState(false),[newFigure,setNewFigure]=React.useState(false),[setupComplete,setSetupComplete]=React.useState(0);
  const pageRef=React.useRef(null),wizardReturn=React.useRef(null),newFigureReturn=React.useRef(null),subReturn=React.useRef(null);
  const takeSubFocus=key=>{if(subReturn.current!==key)return false;subReturn.current=null;return true;};
  React.useEffect(()=>{if(!wizard&&setupComplete){const section=pageRef.current?.querySelector(':scope > .ap-stage-basic');section?.scrollIntoView?.({block:'start'});section?.querySelector('.ap-section-toggle')?.focus?.({preventScroll:true});}},[wizard,setupComplete]);
  const ext=writer.extension;
  useStageSetupAutoOpen({binding,path,ready,stageOn:!!state.value&&!!ext?.assetBindings&&stageActive(stagePrefs(ext,writer.engine)).stage,open:()=>setWizard(true)});
  if(!state.value)return h('div',{className:'ap-card'},state.error?h(ErrorBox,{error:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.99c43f43", { p0: state.error }) : ('读取舞台设置失败（'+state.error+'）')),reload:state.reload}):h(Loading,{shape:'fields'}));
  if(!ext?.assetBindings)return h(StageFirstRun,{writer,cardName});
  const engine=writer.engine,prefs=stagePrefs(ext,engine),active=stageActive(prefs),packs=writer.packs,ttsState=binding.tts?'ok':'off',status=writer.status;
  const enable=key=>writer.write(current=>stageSwitchPatch(current,stageEnable(key,active,prefs)));
  const saveState=h('span',{className:'ap-save-state',role:'status','data-state':typeof status==='object'?'error':status},status==='saving'?(globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…"):status==='saved'?(globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"):'');
  const wizardButton=stageSetupReady(binding)&&h('button',{type:'button',className:'ap-manage ap-wizard-open',ref:wizardReturn,onClick:()=>setWizard(true)},(globalThis.__dshTavernT?.("assetPackSetupUi.b2a70890") ?? "设置向导"));
  const ctx={binding,path,sessionId,cardName,setupComplete,cardId:state.value.card.cardId,onEngine,takeEngineFocus,onJudge,onCommands,headTools:h('span',{className:'ap-stage-head-tools'},saveState,wizardButton),writer,ext,prefs,active,packs,engine,ttsState,nav,enable,setConfirm,openLayer:render=>setLayer(()=>render),
    openPack:(packId,kind,figureId,tab)=>setPackModal({packId,kind,figureId,tab,at:Date.now()}),
    openNewFigure:stageSetupReady(binding)?()=>{newFigureReturn.current=typeof document==='undefined'?null:document.activeElement;setNewFigure(true);}:undefined,
    openMod:state.value.card.cardId&&binding.engineRpc?modId=>setSub(modId==='core.items'?'items':{mod:modId}):undefined,
    onPerformances:()=>setSub('performance'),takePerformanceFocus:()=>takeSubFocus('performance'),
    onVoice:()=>setSub('voice'),takeVoiceFocus:()=>takeSubFocus('voice'),
    onItems:()=>setSub('items'),takeItemsFocus:()=>takeSubFocus('items'),
    onAutoCast:()=>setSub('autoCast'),takeAutoCastFocus:()=>takeSubFocus('autoCast'),
    takeModFocus:modId=>takeSubFocus('mod:'+modId)};
  const closeNewFigure=()=>{setNewFigure(false);setTimeout(()=>{const back=newFigureReturn.current;if(back?.isConnected)back.focus?.({preventScroll:true});},0);};
  const closeSub=key=>()=>{subReturn.current=key;setSub(null);};
  const subPages={performance:StagePerformancePage,voice:StageVoicePage,items:StageItemsPage,autoCast:StageAutoCastPage};
  const page=newFigure&&!wizard?h(NewFigurePage,{ctx,parent:(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"),ensurePack:()=>stageSetupCardPack(ctx),onBack:closeNewFigure,onCreated:closeNewFigure}):
    wizard?h(StageSetupWizard,{ctx,onComplete:()=>{setWizard(false);setSetupComplete(value=>value+1);},onClose:()=>{setWizard(false);setTimeout(()=>wizardReturn.current?.focus?.(),0);}}):
    typeof sub==='string'&&subPages[sub]?h(subPages[sub],{ctx,onBack:closeSub(sub)}):
    sub?.mod?h(StageModPage,{ctx,cardId:state.value.card.cardId,modId:sub.mod,onBack:closeSub('mod:'+sub.mod)}):null;
  return h(React.Fragment,null,
    page?h('div',{className:'ap-card ap-stage-page'},page):
    h('div',{className:'ap-card ap-stage-page',ref:pageRef},
      typeof status==='object'&&h(ErrorBox,{error:status.error,reload:()=>writer.reload()}),
      !ready&&h('p',{className:'ap-alert',role:'status'},(globalThis.__dshTavernT?.("assetPackUi.15c73d81") ?? "素材插件不可用")),
      h(StageSwitches,{ctx}),
      h(StageModSection,{ctx,cardId:ctx.cardId}),
      h(StagePackSection,{ctx,ready,state}),
      ready&&h(StageCastEntry,{ctx}),
      h(StageOpenings,{ctx}),
      h(StagePrompts,{ctx,prompts})),
    packModal&&ready&&h(StagePackModal,{key:packModal.packId+':'+packModal.at,ctx,packId:packModal.packId,kind:packModal.kind,figureId:packModal.figureId,tab:packModal.tab,onClose:()=>setPackModal(null)}),
    layer&&layer(()=>setLayer(null),ctx),
    confirm&&h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(null)}));
}

const STAGE_BUILTIN_SKINS=[['classic',(globalThis.__dshTavernT?.("stageAssetPackCardUi.c0ca4b88") ?? "经典")],['crt',(globalThis.__dshTavernT?.("stageAssetPackCardUi.b8e443f8") ?? "显像管")],['aero',(globalThis.__dshTavernT?.("stageAssetPackCardUi.aa12b97f") ?? "千禧晴空")]];
const SKIN_SEARCH_MIN=8;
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

function StageFirstRun({writer,cardName}) {
  const [busy,setBusy]=React.useState(false),error=typeof writer.status==='object'?writer.status.error:'';
  async function start(){setBusy(true);try{await writer.write(current=>({assetBindings:current.assetBindings,stage:{enabled:true}}));}catch(_){}finally{setBusy(false);}}
  return h('div',{className:'ap-first-run'},
    h('p',{className:'ap-first-title'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.7fccd333") ?? "这张卡还没有舞台设置")),
    h('div',{className:'ap-inline-actions is-start'},h(Button,{primary:true,disabled:busy,onClick:start},h(Glyph,{name:'bubble'}),busy?(globalThis.__dshTavernT?.("replyObserver.82ada826") ?? "正在开启…"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.0cad9ca2") ?? "启用舞台（对话气泡）")),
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
const stageMissingText=missing=>missing.length?(globalThis.__dshTavernT?.("backgroundWait.d6e5de19") ?? "需要")+missing.map(k=>STAGE_NAMES[k]).join((globalThis.__dshTavernT?.("stageAssetPackCardUi.9a3eb340") ?? "和")):undefined;

const STAGE_BASIC_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.02e656b0") ?? "每个开关和模组一样有四种状态：全局开启 / 关闭对没有单独设置的卡生效，并清除这张卡的设置；本卡开启 / 关闭只在这张卡生效，本卡关闭优先。“对话气泡”和“舞台模式”共用这张卡的一项设置，舞台模式需要对话气泡；带舞台的人物卡导入时已是本卡开启。某张卡没有对应素材时，导演不会收到相关说明。");
const AUDIO_ROWS=[['music','BGM','music','music'],['sfx',(globalThis.__dshTavernT?.("common.505e64c2") ?? "音效"),'sfx','sfx'],['ambience',(globalThis.__dshTavernT?.("common.78d3511a") ?? "环境音"),'ambience','soundscape']];
function StageSwitchTag({name,global,card,disabled,busy,writeCard,writeGlobal}) {
  const change=(scope,value)=>{
    if(scope==='card')return writeCard(value);
    if(card!==undefined)writeCard(undefined);
    if(global!==value)writeGlobal(value);
  };
  return h(ModSwitchTag,{name,switches:{global,card:card??null,effective:modSwitchOn(global,card)},cardScoped:true,busy,disabled,onChange:change});
}
function stageSwitchTag(ctx,key,name,disabled) {
  const {global,card}=stageSwitchLayers(ctx.ext,ctx.engine);
  return h(StageSwitchTag,{name,global:global[key]===true,card:card[key],disabled,
    writeCard:value=>ctx.writer.write(ext=>stageSwitchPatch(ext,{[key]:value})),writeGlobal:value=>ctx.writer.global({[key]:value})});
}
function useFocusReturn(takeFocus) {
  const ref=React.useRef(null);
  React.useEffect(()=>{if(takeFocus?.())ref.current?.focus?.();},[]);
  return ref;
}
function StageJumpBtn({jumpRef,label,disabled,onClick}) {
  return h('button',{type:'button',ref:jumpRef,className:'ap-kind-jump','aria-label':label,title:label,disabled,onClick},h(Glyph,{name:'chevRight'}));
}
function StageSwitches({ctx}) {
  const {active}=ctx;
  const row=(key,status,onOpen)=>{const blocked=stageMissing(key,active).some(k=>k!==key);
    return h(SwitchRow,{key,label:STAGE_NAMES[key],icon:STAGE_ICONS[key],disabled:blocked,help:blocked?(key==='stage'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.5d71a3a8") ?? "先打开对话气泡"):stageNeedText(key,active)):undefined,
      tag:stageSwitchTag(ctx,key,STAGE_NAMES[key],blocked),status,onOpen});};
  const sound=([key,label,icon])=>{const missing=stageMissing('stage',active);
    return h(SwitchRow,{key,label,icon,disabled:missing.length>0,help:stageMissingText(missing),
      tag:stageSwitchTag(ctx,key,label,missing.length>0),status:h(StageKindJump,{ctx,kind:key,label}),onOpen:ctx.nav?.openLibrary&&stageKindPacks(ctx,key).length?pressRowJump:undefined});};
  return h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.35ff7705") ?? "基础设置"),help:STAGE_BASIC_HELP,className:'ap-stage-basic',action:ctx.headTools,reveal:ctx.setupComplete},
    row('dialogue'),
    h(StageVoiceRow,{key:'voice',ctx}),
    row('stage',h(StageModeJump,{ctx}),ctx.onEngine?()=>ctx.onEngine():undefined),
    h(StageAutoCastRow,{key:'auto-cast',ctx}),
    AUDIO_ROWS.map(sound),
    h(StageSubRow,{key:'items',ctx,switchKey:'items',label:(globalThis.__dshTavernT?.("common.5c2475c0") ?? "物品"),icon:'item',jumpLabel:(globalThis.__dshTavernT?.("modConfigPages.64942b59") ?? "物品设置"),onOpen:ctx.onItems,takeFocus:ctx.takeItemsFocus}),
    h(StageSubRow,{key:'performance',ctx,switchKey:'performance',label:(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"),icon:'performances',jumpLabel:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e220cb31") ?? "演出组合素材"),onOpen:ctx.onPerformances,takeFocus:ctx.takePerformanceFocus}));
}

const NARRATOR_DEFAULT=Object.freeze({enabled:false});
const narratorCardSwitch=card=>card.enabled===undefined?undefined:card.enabled?'on':'off';
function narratorLayers(ext,reading) {
  const global={...NARRATOR_DEFAULT,...reading?.narrator},card=ext?.stage?.narrator||{};
  return {global,card,effective:{enabled:modSwitchOn(global.enabled===true,narratorCardSwitch(card))}};
}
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
// 通用声音 / 旁白's one row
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
    writeCard:value=>narratorWrite(ctx,'card',{enabled:value===undefined?undefined:value==='on'}),writeGlobal:value=>narratorWrite(ctx,'global',{enabled:value})});
  return h('article',{ref:root,className:'ap-mod-detail ap-voice-page',onKeyDown:subpageKeys(onBack)},
    h(SubpageHead,{parent:(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"),title:(globalThis.__dshTavernT?.("common.0f10bb37") ?? "配音"),help:h(Help,{text:VOICE_HELP.page,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.01a52e99") ?? "配音 说明")}),onBack}),
    h(StageVoiceProblems,{ctx}),
    h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.94cbdd48") ?? "默认声音"),foldKey:'voice/general',help:VOICE_HELP.general,action:stageVoiceBackendLink(ctx)},
      h(StagePointedVoice,{ctx,row:pointed.rows?.[0],onChanged:pointed.reload})),
    h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.db8506c7") ?? "默认旁白"),foldKey:'voice/narrator',help:bubble?VOICE_HELP.narr:VOICE_HELP.needBubble,action:narratorTag},
      h(StagePointedVoice,{ctx,row:pointed.rows?.[1],onChanged:pointed.reload})),
    h(StageCastVoices,{ctx}));
}
const stageVoiceBackendLink=ctx=>ctx.nav?.openTab?h(Button,{className:'ap-link ap-voice-backend',onClick:()=>ctx.nav.openTab('dsh-tts:voice')},(globalThis.__dshTavernT?.("assetPackVoiceUi.5b5cb928") ?? "语音后端 ›")):null;
// 角色声音: the card's enabled figures (cast order)
function StageCastVoices({ctx}) {
  const rows=stageFigureRows(ctx).filter(row=>row.figure?.enabled).map(row=>({...row,
    face:h(FigureCastFace,{binding:ctx.binding,packId:row.ref.packId,pack:row.pack,figure:row.figure,sprites:row.sprites,avatar:figureAvatar(row.figure,row.sprites),label:'',className:'ap-avatar is-mini',frame:'face'})}));
  const library=ctx.nav?.openLibrary&&h(Button,{className:'ap-link',onClick:()=>ctx.nav.openLibrary({kind:'figures'})},(globalThis.__dshTavernT?.("stageAssetPackCardUi.5d44ea29") ?? "素材库 ›"));
  return h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.3fc3637f") ?? "角色声音"),meta:rows.length||undefined,foldKey:'voice/cast',help:VOICE_HELP.cast,action:library,className:'ap-cast-voices-section'},
    h(CastVoiceList,{binding:ctx.binding,rows,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.3fc3637f") ?? "角色声音"),onOpen:ref=>ctx.openPack(ref.packId,'figures',ref.figureId,'voice')}));
}
function StageSubRow({ctx,switchKey,label,icon,jumpLabel,onOpen,takeFocus}) {
  const jump=useFocusReturn(takeFocus),missing=stageMissing('stage',ctx.active);
  return h(SwitchRow,{label,icon,disabled:missing.length>0,help:stageMissingText(missing),
    tag:stageSwitchTag(ctx,switchKey,label,missing.length>0),onOpen:onOpen?pressRowJump:undefined,
    status:onOpen?h(StageJumpBtn,{jumpRef:jump,label:jumpLabel,onClick:()=>onOpen()}):null});
}
function StagePerformancePage({ctx,onBack}) {
  const root=React.useRef(null);
  React.useEffect(()=>{root.current?.querySelector('button')?.focus();},[]);
  return h('article',{ref:root,className:'ap-mod-detail',onKeyDown:subpageKeys(onBack)},
    h(SubpageHead,{parent:(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"),title:(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"),onBack}),
    h(ModEntries,{ctx,modId:'core.performance',kind:'performances'}));
}
function StageModeJump({ctx}) {
  const jump=useFocusReturn(ctx.takeEngineFocus);
  return ctx.onEngine?h(StageJumpBtn,{jumpRef:jump,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.ec69a10e") ?? "舞台模式设置"),onClick:()=>ctx.onEngine()}):null;
}
const AUTO_CAST_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.05c8eda8") ?? "正文出现未准备素材的人物时，后台自动搜库或实时生成人设、立绘与声音，放进这张卡的「自动素材」包；会用到生图和后台模型。");
const AUTO_CAST_NEED=(globalThis.__dshTavernT?.("stageAssetPackCardUi.2717c379") ?? "自动素材给对话气泡里的人物配图和声音，要先打开对话气泡。");
const AUTO_CAST_LEVELS=[['saving',(globalThis.__dshTavernT?.("stageAssetPackCardUi.a28efd69") ?? "节省")],['balanced',(globalThis.__dshTavernT?.("stageAssetPackCardUi.d86368ea") ?? "平衡")],['aggressive',(globalThis.__dshTavernT?.("stageAssetPackCardUi.5a628f65") ?? "激进")]];
const AUTO_CAST_LEVEL_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.dd9e5918") ?? "没有素材的新人物先借素材库里通用角色的立绘登场，后台再按这里的策略给他画自己的立绘和表情，重要的人先画。节省：只画故事的主要人物，表情多用一张平和顶替，最省额度。平衡：也画会再出场的人物，常用的表情补齐，一次性的路人一直借着通用角色。激进：说过话的人都画，用到的表情都补齐。");
const AUTO_CAST_DEFAULT={enabled:false,level:'balanced',sprites:true,voices:true,music:false};
const autoCastLevel=level=>({late:'balanced',eager:'balanced',all:'aggressive'})[level]||level;
function autoCastLayers(ctx) { const global={...AUTO_CAST_DEFAULT,...ctx.writer.autoCast?.values}; return {global:{...global,level:autoCastLevel(global.level)},card:ctx.ext?.stage||{}}; }
function autoCastFieldControl(ctx,scope,key,global,card) {
  const own=scope==='card'?card.autoCast?.[key]!==undefined:global[key]!==AUTO_CAST_DEFAULT[key];
  const writeCard=value=>ctx.writer.write(ext=>stagePatch(ext,{autoCast:autoCastCardLayer(ext,key,value)}));
  const set=value=>scope==='card'?writeCard(value):ctx.writer.autoCastGlobal({[key]:value});
  const reset=()=>scope==='card'?writeCard(undefined):ctx.writer.autoCastGlobal({[key]:AUTO_CAST_DEFAULT[key]});
  const resetLabel=scope==='card'?(globalThis.__dshTavernT?.("modConfigUi.ed48afc4") ?? "恢复为全局"):(globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认");
  return {own,set,reset,resetLabel};
}
function StageAutoCastRow({ctx}) {
  const jump=useFocusReturn(ctx.takeAutoCastFocus),blocked=!ctx.active.dialogue,{global,card}=autoCastLayers(ctx),loading=!ctx.writer.autoCast;
  const tag=h(StageSwitchTag,{name:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8c0ec588") ?? "自动素材"),global:global.enabled===true,card:card.switches?.autoCast,disabled:blocked||loading,
    writeCard:value=>ctx.writer.write(ext=>stageSwitchPatch(ext,{autoCast:value})),writeGlobal:value=>ctx.writer.autoCastGlobal({enabled:value})});
  return h(SwitchRow,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8c0ec588") ?? "自动素材"),icon:'figures',disabled:blocked,help:blocked?AUTO_CAST_NEED:AUTO_CAST_HELP,tag,onOpen:pressRowJump,
    status:h(StageJumpBtn,{jumpRef:jump,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f859aa6b") ?? "自动素材设置"),disabled:blocked,onClick:()=>ctx.onAutoCast()})});
}
const AUTO_CAST_PARTS=[
  {key:'sprites',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f7e1d413") ?? "自动立绘"),service:(globalThis.__dshTavernT?.("imageSettings.71105975") ?? "配图设置"),
    help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.54f6bc66") ?? "新人物没有立绘时，后台按生成策略给他画人设图和各表情的立绘；走配图的生图渠道，按渠道计费。关掉后新人物一直借着通用角色的立绘。"),
    open:ctx=>ctx.nav?.openSettings?()=>ctx.nav.openSettings((globalThis.__dshTavernT?.("common.27848450") ?? "配图")):null},
  {key:'voices',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8cc0c172") ?? "自动配音"),service:(globalThis.__dshTavernT?.("ttsClient.049c7172") ?? "语音后端"),
    help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.935a524e") ?? "新人物登场时，从下面的可选声音里挑一个贴合的配给他；只是挑声音，不另外花钱，合成时按这个声音的语音服务计费。关掉后新人物没有声音。"),
    open:ctx=>ctx.nav?.openTab?()=>openVoiceSettings(ctx.nav,null):null},
  {key:'music',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.0b7aed28") ?? "自动 BGM"),service:(globalThis.__dshTavernT?.("stageAssetPackCardUi.7c1787d4") ?? "音乐生成设置"),
    help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.d8d88fc6") ?? "后台按剧情为缺少合适配乐的段落申请新曲，按音乐服务计费，完成后写入本卡曲库供后续回合选用。默认关闭。"),
    open:ctx=>ctx.nav?.openTab?()=>openVoiceSettings(ctx.nav,'music'):null}];
function AutoCastPart({ctx,part,scope,global,card,services,loading}) {
  const {own,set,reset,resetLabel}=autoCastFieldControl(ctx,scope,part.key,global,card);
  const checked=(scope==='card'?card.autoCast?.[part.key]??global[part.key]:global[part.key])===true,open=part.open(ctx);
  const jump=!open?null:services&&services[part.key]===false?h(HintLine,{key:'hint',link:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.63595e95") ?? "未配置"),label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.b1e2779d", { p0: part.service }) : (part.service+'（未配置）')),onAction:open}):
    h('button',{key:'jump',type:'button',className:'ap-kind-jump','aria-label':part.service,title:part.service,onClick:open},h(Glyph,{name:'chevRight'}));
  return h(InlineRow,{label:part.label,className:'fork-cfg-field ap-auto-cast-part',help:h(React.Fragment,null,h(Help,{text:part.help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: part.label }) : (part.label+' 说明'))}),own?h(OverrideDot,{layer:scope}):null)},
    h(Switch,{bare:true,label:part.label,checked,disabled:loading,onChange:set}),
    own?h(ResetButton,{label:resetLabel,onClick:reset}):null,jump);
}
function autoCastCardLayer(ext,key,value) {
  const next={...(ext?.stage?.autoCast||{})};
  if(value===undefined)delete next[key];else next[key]=value;
  return Object.keys(next).length?next:undefined;
}
const AUTO_CAST_PROBLEM={cast:(globalThis.__dshTavernT?.("stageAssetPackCardUi.5c3a2ea7") ?? "选角助理没跑成，这一轮的新人物都按新建处理"),write:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b3dbf4bd") ?? "没能写进自动素材包"),draw:(globalThis.__dshTavernT?.("stageAssetPackCardUi.c3cf5220") ?? "有一张图没画成")};
const AUTO_CAST_REASON={REVISION_CONFLICT:(globalThis.__dshTavernT?.("stageAssetPackCardUi.698ee51b") ?? "素材在别处改动过，下一轮会重新写"),ASSET_UNAVAILABLE:(globalThis.__dshTavernT?.("stageAssetPackCardUi.1e960789") ?? "要用的素材包读不到"),LIMIT_EXCEEDED:(globalThis.__dshTavernT?.("stageAssetPackCardUi.53db02ab") ?? "自动素材包超过了大小上限"),NOT_AUTHORIZED_WRITER:(globalThis.__dshTavernT?.("stageAssetPackCardUi.ecba71af") ?? "素材库没有开放自动写入")};
function autoCastNotes(status) {
  const p=status?.problem;
  if(!p)return [];
  const when=new Date(p.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  return [when+' '+AUTO_CAST_PROBLEM[p.kind]+(p.error?'：'+(AUTO_CAST_REASON[p.error.split(/[:：]/)[0].trim()]||p.error):'')];
}
function StageAutoCastPage({ctx,onBack}) {
  const root=React.useRef(null),[scope,setScope]=React.useState(ctx.ext?.stage?.autoCast&&Object.keys(ctx.ext.stage.autoCast).length?'card':'global'),[status,setStatus]=React.useState(null);
  React.useEffect(()=>{root.current?.querySelector('button')?.focus();},[]);
  React.useEffect(()=>{let live=true;ctx.binding.rpc('getAutoCastStatus',{path:ctx.path}).then(value=>{if(live)setStatus(value);},()=>{});return ()=>{live=false;};},[ctx.path]);
  const notes=autoCastNotes(status),{global,card}=autoCastLayers(ctx),loading=!ctx.writer.autoCast;
  const {own,set,reset,resetLabel}=autoCastFieldControl(ctx,scope,'level',global,card);
  const value=autoCastLevel(scope==='card'?card.autoCast?.level??global.level:global.level);
  return h('article',{ref:root,className:'ap-mod-detail ap-auto-cast-page',onKeyDown:subpageKeys(onBack)},
    h(SubpageHead,{parent:(globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"),title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8c0ec588") ?? "自动素材"),help:h(Help,{text:AUTO_CAST_HELP,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.cf10f06a") ?? "自动素材 说明")}),onBack}),
    h('div',{className:'fork-cfg-scope-row'},h(ScopeSwitch,{value:scope,onChange:setScope,cardName:ctx.cardName})),
    loading?h(Loading,{shape:'fields'}):h(InlineGrid,{columns:1,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f859aa6b") ?? "自动素材设置"),className:'fork-cfg-list'},
      h(InlineField,{kind:'menu',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.3b1f7cc4") ?? "生成策略"),className:'fork-cfg-field',value,options:AUTO_CAST_LEVELS.map(([v,label])=>({value:v,label})),
        help:h(React.Fragment,null,h(Help,{text:AUTO_CAST_LEVEL_HELP,label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.34892ec7") ?? "生成策略 说明")}),own?h(OverrideDot,{layer:scope}):null),onCommit:set,
        trail:own?[h(ResetButton,{key:'reset',label:resetLabel,onClick:reset})]:[]}),
      AUTO_CAST_PARTS.map(part=>h(AutoCastPart,{key:part.key,ctx,part,scope,global,card,services:status?.services,loading}))),
    loading?null:h(AutoCastVoices,{ctx}),
    notes.map((text,index)=>h('p',{key:index,className:'ap-reading-note',role:'status'},h('span',null,text))));
}
const AUTO_CAST_VOICES_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.384cade9") ?? "素材助手给新人物配声音时，只从这里的声音里挑。「默认」自动包含写了使用情景的声音，以及通用声音、旁白声音所在素材包里的声音，不能逐个开关；想自己增减，先复制成新预设再改。");
function AutoCastVoices({ctx}) {
  const {binding}=ctx,[error,setError]=React.useState('');
  const list=useVoiceLoad(()=>binding.service.listVoiceCatalogue(),[binding],{keep:true}),preview=useVoicePreview(binding,null);
  const systemPacks=useSystemVoicePacks(binding),rows=list.value?defaultCastVoices(list.value,systemPacks):null;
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
  const go=rows&&!rows.length&&ctx.onVoice?h(HintLine,{link:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.63595e95") ?? "未配置"),label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.cfcbcd93") ?? "配音设置（未配置）"),onAction:()=>ctx.onVoice()}):null;
  return h(StageSection,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.05828d8d") ?? "可选声音"),meta:rows?.length||undefined,foldKey:'auto-cast/voices',help:AUTO_CAST_VOICES_HELP,aside:go,action:presets,className:'ap-vx-auto'},
    error&&h('p',{className:'ap-alert',role:'alert'},error),
    list.error&&!list.value?h(VoiceLoadError,{error:voiceErrorText(list.error),retry:list.reload}):
    rows===null?h(VoiceLoading,{count:3}):rows.length?h('ul',{className:'ap-vx-rows','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.05828d8d") ?? "可选声音")},rows.map(row)):null,
    preview.dialog);
}
function stageKindPacks(ctx,kind) {
  const global=ctx.binding?.globalEnabledPackIds||[],bound=ctx.ext.assetBindings.boundPackIds;
  const used=ctx.packs.filter(pack=>!pack.error&&pack.manifest&&(global.includes(pack.manifest.id)||bound.includes(pack.manifest.id))&&packCount(pack,kind)>0);
  return [...used.filter(pack=>global.includes(pack.manifest.id)),...used.filter(pack=>!global.includes(pack.manifest.id))];
}
function StageKindJump({ctx,kind,label,packIds}) {
  const packs=ctx.nav?.openLibrary?stageKindPacks(ctx,kind).filter(pack=>!packIds?.length||packIds.includes(pack.manifest.id)):[];
  if(!packs.length)return null;
  const go=pack=>ctx.nav.openLibrary({packId:pack.manifest.id,kind});
  const name=(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.ea3ef675", { p0: label }) : ('在舞台素材查看'+label));
  if(packs.length===1)return h('button',{type:'button',className:'ap-kind-jump','aria-label':name,title:name,onClick:()=>go(packs[0])},h(Glyph,{name:'chevRight'}));
  return h(Popover,{label:name,className:'ap-kind-jump-anchor',trigger:({toggle,open})=>h('button',{type:'button',className:'ap-kind-jump','aria-label':name,title:name,'aria-expanded':open,onClick:toggle},h(Glyph,{name:'chevRight'})),
    content:close=>packs.map(pack=>h(MenuItem,{key:pack.manifest.id,onClick:()=>{close();go(pack);}},pack.manifest.name))});
}

const STAGE_PACKS_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.95429a0b") ?? "这张卡用到的素材包，「导出」把人物卡连同本卡素材包和模组打成 DSH 人物卡，「导入」打开卡片 ZIP。");
function StagePackSection({ctx,ready,state}) {
  const {binding,ext}=ctx,scope=usePackScope({binding,ctx,packs:ctx.packs});
  const [manage,setManage]=React.useState(false),[query,setQuery]=React.useState(''),[kind,setKind]=React.useState(''),[sort,setSort]=usePackSort(),frozen=React.useRef(null);
  const packs=ctx.packs.filter(p=>!stageWidgetOnlyPack(p)),hidden=new Set(ctx.packs.filter(stageWidgetOnlyPack).map(p=>p.manifest.id));
  if(ext.modConfigPackId)hidden.add(ext.modConfigPackId);
  const ids=packs.map(p=>p.manifest.id),byId=new Map(packs.map(p=>[p.manifest.id,p])),bound=ext.assetBindings.boundPackIds.filter(id=>!hidden.has(id)),global=binding.globalEnabledPackIds||[];
  const automaticRank=id=>global.includes(id)?0:byId.get(id)?.automatic?1:2;
  const effective=globalFirst([...bound,...ids.filter(id=>global.includes(id)&&!bound.includes(id))],global).sort((a,b)=>automaticRank(a)-automaticRank(b));
  if(manage&&!frozen.current)frozen.current=new Map(effective.map(id=>[id,automaticRank(id)]));if(!manage)frozen.current=null;
  const picker=React.useRef(null),serial=React.useRef(0),pick=()=>picker.current?.click?.();
  const importFile=file=>{const key='card-import-'+(++serial.current);
    ctx.openLayer(close=>h(CardImportSheet,{key,binding,path:ctx.path,file,cardName:ctx.cardName,onPick:pick,onClose:close,onDone:()=>{close();ctx.writer.reload();state?.reload?.();}}));};
  const exportCard=()=>ctx.openLayer(close=>h(DshCardExportSheet,{binding,path:ctx.path,cardName:ctx.cardName,onClose:close}));
  const row=control=>id=>h(PackRow,{key:id,id,pack:byId.get(id),scope,kind:manage?kind:'',onOpen:(packId,k)=>ctx.openPack(packId,k),control,previews:true});
  const pass=packFilter(byId,query,kind),toggleManage=next=>{setManage(next);setQuery('');setKind('');};
  const head=!ready?null:manage?h(Button,{className:'ap-manage is-done','aria-expanded':true,onClick:()=>toggleManage(false)},(globalThis.__dshTavernT?.("common.33246f6a") ?? "完成")):
    h('span',{className:'ap-pack-head-actions'},
      h(Button,{className:'ap-manage','aria-expanded':false,onClick:()=>toggleManage(true)},(globalThis.__dshTavernT?.("common.4989b5cf") ?? "管理")),
      h(Button,{className:'ap-manage','aria-haspopup':'dialog',onClick:exportCard},(globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
      h(Popover,{label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.c5622030") ?? "素材包操作"),className:'ap-pack-more',
        trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.c5622030") ?? "素材包操作"),'aria-haspopup':'menu','aria-expanded':open,onClick:toggle}),
        content:close=>[h(MenuItem,{key:'import',onClick:()=>{close();pick();}},(globalThis.__dshTavernT?.("common.60e2bcad") ?? "导入"))]}));
  return h(StageSection,{title:(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),meta:manage?ids.length:effective.length,help:STAGE_PACKS_HELP,className:'ap-pack-section',action:head,reveal:manage},
    ready&&h('input',{ref:picker,type:'file',accept:'.zip',hidden:true,tabIndex:-1,'aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.94e77f78") ?? "导入卡 ZIP"),onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)importFile(file);}}),
    !ready?h('p',{className:'ap-empty'},(globalThis.__dshTavernT?.("assetPackUi.15c73d81") ?? "素材插件不可用")):manage?h(React.Fragment,null,
      h('div',{className:'ap-pack-toolbar'},h(PackSearchBox,{label:(globalThis.__dshTavernT?.("assetPackUi.ea7fa6ac") ?? "搜索素材包"),value:query,onChange:setQuery}),packs.length>0&&h(KindSortTools,{packs,kind,setKind,sort,onSort:setSort})),
      h(PackList,{ids:orderPacks([...ids,...[...frozen.current.keys()].filter(id=>!byId.has(id)&&effective.includes(id))].filter(pass),{byId,sort,kind,rank:id=>frozen.current.get(id)??3}),render:row(),
        empty:h(EmptyState,{noun:(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),query,filter:kind&&kinds[kind],text:!query.trim()&&kind?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.d0cc86a8", { p0: kinds[kind] }) : ('没有含「'+kinds[kind]+'」的素材包')):undefined,onClear:()=>{setQuery('');setKind('');}})}),
      ctx.nav?.openLibrary&&h('p',{className:'ap-more-link'},h(Button,{className:'ap-inline-link',onClick:()=>ctx.nav.openLibrary({})},(globalThis.__dshTavernT?.("stageAssetPackCardUi.387a85dc") ?? "去舞台素材安装或新建 ›")))):
    effective.length?h('ul',{className:'ap-pack-list is-current','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.03fb22dc") ?? "当前素材包")},effective.map(row('static'))):h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.07b15858") ?? "未使用素材包")}),
    h(ErrorBox,{error:scope.error}));
}
// 导出 DSH 人物卡 — card export with selected packs and world books.
const DSHCARD_FORMATS={dshcard:{label:(globalThis.__dshTavernT?.("cardLibrary.3540fc1e") ?? "DSH 人物卡"),note:(globalThis.__dshTavernT?.("stageAssetPackCardUi.bffddbb9") ?? "带素材包、插件和世界书，可以加密、压缩素材"),extension:'.dshcard',description:(globalThis.__dshTavernT?.("cardLibrary.3540fc1e") ?? "DSH 人物卡"),type:'application/zip'},
  json:{label:'JSON',note:(globalThis.__dshTavernT?.("stageAssetPackCardUi.9d30f1f9") ?? "只有卡片数据和世界书"),extension:'.json',description:(globalThis.__dshTavernT?.("cardLibrary.5e57a324") ?? "JSON 人物卡"),type:'application/json'},
  png:{label:'PNG',note:(globalThis.__dshTavernT?.("stageAssetPackCardUi.1eab087c") ?? "封面图里带卡片数据和世界书"),extension:'.png',description:(globalThis.__dshTavernT?.("cardLibrary.a77b5c33") ?? "PNG 人物卡"),type:'image/png'}};
const DSHCARD_IMPORT_LIMIT=8*1024**3;
const DSHCARD_COMPRESS_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.9a0d3f24") ?? "导出时把随卡素材包里的素材压小，本机的原文件不变。图片转成 WebP（质量 80），音乐转成 Opus 96 kbps、环境音 80 kbps；口型和眨眼贴片保持无损，音效和配音参考不压。已经压缩过的素材原样带走，不会再压一次。");
const DSHCARD_COMPRESS_OPTIONS=[{value:'on',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.4b8163f5") ?? "压缩")},{value:'off',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a8bc90c8") ?? "不压缩")}];
const dshCardPackStartsLeft=pack=>pack.automatic===true;
const DSHCARD_FAILURE={TAVERN_NOT_FOUND:(globalThis.__dshTavernT?.("stageAssetPackCardUi.2dbbb18e") ?? "找不到这张人物卡。"),REVISION_CONFLICT:(globalThis.__dshTavernT?.("stageAssetPackCardUi.cfc0ffe1") ?? "人物卡刚刚改过，请再导出一次。")};
const DSHCARD_SAVE_FAILURE={
  QuotaExceededError:()=>(globalThis.__dshTavernT?.("stageAssetPackCardUi.8d7e2886") ?? "保存位置空间不够。清出空间或换个保存位置后再导出一次。"),
  NoModificationAllowedError:error=>(globalThis.__dshTavernT?.("stageAssetPackCardUi.b63c61d5") ?? "文件写到一半被别的程序占住了（常见是杀毒软件在扫描刚写入的文件，「下载」文件夹里最容易碰到）")+(error.tries?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.649f254e", { p0: error.tries }) : ('，自动重试 '+error.tries+' 次都没写完')):'')+(globalThis.__dshTavernT?.("stageAssetPackCardUi.3e590df3") ?? "。换一个不在「下载」里的文件夹再导出一次。")};
const dshCardFailure=(error,saving)=>DSHCARD_FAILURE[error?.code]||(error?.step?error.message:saving
  ?(globalThis.__dshTavernT?.("stageAssetPackCardUi.830b3106") ?? "保存文件时出错：")+(DSHCARD_SAVE_FAILURE[error?.name]?.(error)||(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.87ee52c7", { p0: (error?.name&&error.name!=='Error'?error.name+' ':'')+String(error?.message||error) }) : ((error?.name&&error.name!=='Error'?error.name+' ':'')+String(error?.message||error)+'。请再导出一次。')))
    +(globalThis.__dshTavernT?.("stageAssetPackCardUi.74647081") ?? "没写完的文件已删除；如果文件夹里留下了同名的 .crswap 文件，可以直接删掉。")
  :playerErrorText(error,{fallback:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.b147868b", { p0: String(error?.message||error) }) : ('导出时出错：'+String(error?.message||error)))}));
const dshCardClock=ms=>{const s=Math.max(0,Math.round(ms/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};
const DSHCARD_BASE_FILE='#file';
const DSHCARD_BASE_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.c1f0a5e4") ?? "更新包只带这张卡和对方还没有的素材文件。对方要已经装过所选的那一版，在人物卡库用它更新这张卡。");
const dshCardReleaseName=release=>(release.version?'v'+release.version:(globalThis.__dshTavernT?.("stageAssetPackCardUi.fb6d6cc3") ?? "未标版本"))+'　'+dshCardStamp(release.exportedAt)+(release.source==='file'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.b6abda5e") ?? "（来自文件）"):'');
const dshCardStamp=ms=>{const at=new Date(ms),two=n=>String(n).padStart(2,'0');return (at.getMonth()+1)+'-'+at.getDate()+' '+two(at.getHours())+':'+two(at.getMinutes());};
const dshCardNextVersion=version=>{const match=/^(.*?)(\d+)(\D*)$/.exec(version);return match?match[1]+(Number(match[2])+1)+match[3]:version;};
const dshCardReleaseLabel=release=>{const at=new Date(release.exportedAt);return (globalThis.__dshTavernT?.("stageAssetPackCardUi.dba01a5d") ?? "更新包，相对 ")+(release.version?'v'+release.version:(globalThis.__dshTavernT?.("stageAssetPackCardUi.79ab42fb") ?? "上一版"))+'（'+(at.getMonth()+1)+'-'+at.getDate()+(release.source==='file'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.9badab4b") ?? "，来自文件"):'')+'）';};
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
// Export jobs persist across sheet close / tab switches; only explicit cancel aborts.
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
    const packs=scope.packs.map(({id,title,required})=>{
      const row=byId.get(id);
      return {...row,manifest:row?.manifest||{id,name:title||(globalThis.__dshTavernT?.("assetPackUi.7e1eb819") ?? "无法读取的素材包")},required};
    });
    return {packs,books:dshCardBooks(books).map(book=>({...book,key:JSON.stringify(book.source)})),version:releases.version,releases:releases.releases};
  },[path]);
  const [leftChoice,setLeftPacks]=React.useState(null),[leftBooks,setLeftBooks]=React.useState(()=>new Set());
  const {work,problem,saved}=useDshCardJob(path),say=view=>dshCardStart(path,{view:{...DSHCARD_IDLE,...view}});
  const [format,setFormat]=React.useState('dshcard'),[password,setPassword]=React.useState(''),[compress,setCompress]=React.useState(true);
  const [base,setBase]=React.useState(''),[typedVersion,setVersion]=React.useState(null),[adding,setAdding]=React.useState(false),[estimate,setEstimate]=React.useState(null),[asking,setAsking]=React.useState(false);
  const baseFile=React.useRef(null),picking=React.useRef(false);
  const dsh=format==='dshcard',encrypt=dsh&&password.length>0,file=DSHCARD_FORMATS[format];
  const close=()=>{const current=dshCardJobs.get(path);if(current&&!current.view.work)dshCardJobs.delete(path);onClose();};
  const value=state.value,packs=value?.packs||[],books=value?.books||[];
  const switchable=packs.filter(p=>!p.required&&!stageWidgetOnlyPack(p)).map(p=>p.manifest.id);
  const leftPacks=leftChoice??new Set(packs.filter(p=>switchable.includes(p.manifest.id)&&dshCardPackStartsLeft(p)).map(p=>p.manifest.id));
  const picked=packs.filter(p=>!leftPacks.has(p.manifest.id)),sizes=packs.map(stagePackBytes),total=picked.reduce((sum,pack)=>sum+(stagePackBytes(pack)||0),0);
  const compressing=dsh&&compress&&picked.length>0,releases=value?.releases||[],release=releases.find(r=>r.id===base)||null,updating=dsh&&!!release&&picked.length>0;
  const savedVersion=value?.version||'',version=typedVersion??(releases[0]&&releases[0].version===savedVersion?dshCardNextVersion(savedVersion):savedVersion),pickedIds=picked.map(p=>p.manifest.id).join(',');
  async function clearReleases(){await binding.rpc('clearCardReleases',{path});setBase('');await state.reload();}
  React.useEffect(()=>{
    setEstimate(null);if(!updating)return;let live=true;
    binding.rpc('estimateCardUpdate',{path,releaseId:base,packIds:pickedIds.split(',')}).then(next=>{if(live)setEstimate(next);},()=>{});
    return()=>{live=false;};
  },[updating,base,pickedIds]);
  function chooseBase(next){
    if(next===DSHCARD_BASE_FILE){baseFile.current?.click();return;}
    setBase(next);const chosen=releases.find(r=>r.id===next);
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
  const allPacks=leftPacks.size===0,allBooks=leftBooks.size===0;
  function stop(){const current=dshCardJobs.get(path);if(!current?.controller||!current.view.work)return;current.cancelled=true;current.controller.abort();}
  async function run(){
    if(work||picking.current||!value)return;
    say({});
    let target=null;picking.current=true;
    const name=(cardName||(globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"))+(dsh&&version?'-v'+version:'')+(updating?(globalThis.__dshTavernT?.("stageAssetPackCardUi.051c8bf9") ?? "-更新包"):'')+(encrypt?(globalThis.__dshTavernT?.("cardLibrary.2f0a5f59") ?? "-加密"):'');
    try{target=binding.pickSave?await binding.pickSave({name,description:file.description,extension:file.extension,type:file.type}):null;}
    catch(error){if(error?.name!=='AbortError')say({problem:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e95aa5ed") ?? "没能打开保存位置，请重试。")});return;}
    finally{picking.current=false;}
    const startedAt=Date.now();
    const current=dshCardStart(path,{controller:new AbortController(),cancelled:false,view:{...DSHCARD_IDLE,work:{stage:'pack',done:0,total:0,pack:'',startedAt,stageAt:startedAt}}});
    const put=patch=>dshCardPut(path,current,patch),setWork=next=>put(view=>({work:typeof next==='function'?next(view.work):next}));
    let saving=false,loaded=0,filename='';
    const tell=(outcome,total,reason)=>{if(saving)void binding.rpc?.('cardExportSaved',{outcome,filename,loaded,total,...(reason?{reason}:{})}).catch(()=>{});};
    try{
      const worldBooks=leftBooks.size?books.filter(book=>!leftBooks.has(book.key)).map(book=>book.source):undefined;
      if(dsh&&version!==savedVersion)await binding.rpc('setCardVersion',{path,version});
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
      h('ul',{className:'ap-dshcard-list','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.18908852") ?? "随卡素材包")},packs.map((pack,index)=>h('li',{key:pack.manifest.id,className:'ap-pack-row ap-dshcard-row'},
        check(!leftPacks.has(pack.manifest.id),pack.manifest.name,switchable.includes(pack.manifest.id)?()=>flipPack(pack.manifest.id):null),h('span',{className:'ap-dshcard-name',title:pack.manifest.name},pack.manifest.name),sizes[index]&&h('span',{className:'ap-pack-size'},stageBytesText(sizes[index])))))),
    books.length>0&&group('books',(globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"),books.length,(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.7f6cfab2", { p0: books.length-leftBooks.size, p1: books.length }) : ('已选 '+(books.length-leftBooks.size)+'/'+books.length)),(globalThis.__dshTavernT?.("stageAssetPackCardUi.051a2273") ?? "勾选的世界书合并进导出的卡；没勾的不带走。"),
      allButton(allBooks,(globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书"),()=>setLeftBooks(allBooks?new Set(books.map(book=>book.key)):new Set())),
      h('ul',{className:'ap-dshcard-list','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.0fb05215") ?? "随卡世界书")},books.map((book,index)=>h('li',{key:book.key,className:'ap-pack-row ap-dshcard-row'},
        check(!leftBooks.has(book.key),book.name,()=>flipBook(book.key)),h('span',{className:'ap-dshcard-name',title:book.name},book.name),
        index===0&&books.length>1&&h('span',{className:'ap-pack-size'},(globalThis.__dshTavernT?.("common.0bc681d6") ?? "主书")))))),
    dsh&&releases.length>0&&group('releases',(globalThis.__dshTavernT?.("stageAssetPackCardUi.f37ecd8a") ?? "发布记录"),releases.length,(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.2a23e842", { p0: String(releases.length) }) : (String(releases.length)+' 条')),
      (globalThis.__dshTavernT?.("stageAssetPackCardUi.4beb7dd3") ?? "每次导出人物卡都会记一条，更新包要以其中一条为基线；清空后只能导出完整包。"),
      h(Button,{className:'ap-manage',disabled:!!work,onClick:()=>setAsking(true)},(globalThis.__dshTavernT?.("stageAssetPackCardUi.471a44a6") ?? "清空记录")),
      h('ul',{className:'ap-dshcard-list ap-dshcard-releases','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.f37ecd8a") ?? "发布记录")},releases.map((r,index)=>h('li',{key:r.id,className:'ap-pack-row ap-dshcard-row'},
        h('span',{className:'ap-dshcard-name',title:dshCardReleaseName(r)},dshCardReleaseName(r)),
        index===0&&h('span',{className:'ap-pack-size'},(globalThis.__dshTavernT?.("assetPackVoiceUi.7e805a12") ?? "最新")),
        typeof r.size==='number'&&h('span',{className:'ap-pack-size'},stageBytesText(r.size)))))),
    (!dsh||!packs.length)&&!books.length&&h(EmptyState,{compact:true,text:dsh?(globalThis.__dshTavernT?.("stageAssetPackCardUi.f3cec7b9") ?? "这张卡没有素材包和世界书"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.0eab62e6") ?? "这张卡没有世界书")}),
    problem&&h(CatBand,{role:'alert'},problem));
  const verb=encrypt?(globalThis.__dshTavernT?.("stageAssetPackCardUi.6c17d84d") ?? "加密导出"):(globalThis.__dshTavernT?.("common.18889679") ?? "导出");
  const progress=work&&(()=>{
    const fraction=work.total>0?Math.min(1,work.done/work.total):0,now=Date.now(),spent=now-work.startedAt,inStage=now-work.stageAt;
    const left=fraction>0.02&&fraction<1?inStage/fraction*(1-fraction):null;
    const step=work.stage==='compress'?(work.pack?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.c43cdef6", { p0: work.pack }) : ('正在压缩「'+work.pack+'」')):(globalThis.__dshTavernT?.("stageAssetPackCardUi.dcaf4065") ?? "正在压缩素材")):work.stage==='save'?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.0da3557f", { p0: stageBytesText(work.done), p1: stageBytesText(work.total) }) : ('正在保存 '+stageBytesText(work.done)+' / '+stageBytesText(work.total))):work.stage==='encrypt'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.ed479ced") ?? "正在加密"):!work.total?(globalThis.__dshTavernT?.("common.572335f8") ?? "正在准备…"):work.pack?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.c80725c2", { p0: work.pack }) : ('正在打包「'+work.pack+'」')):(globalThis.__dshTavernT?.("stageAssetPackCardUi.a04d3121") ?? "正在打包卡片");
    return h('div',{className:'ap-dshcard-progress'},
      h('div',{className:'ap-cat-progress',role:'progressbar','aria-label':(globalThis.__dshTavernT?.("transfer.1baef607") ?? "导出进度"),'aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':Math.round(fraction*100)},h('span',{style:{width:fraction*100+'%'}})),
      h('p',{className:'ap-cat-job-meta',role:'status'},h('span',{className:'ap-dshcard-pct'},Math.floor(fraction*100)+'%'),h('span',{className:'ap-dshcard-step'},step),
        h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.d716abaf", { p0: dshCardClock(spent) }) : ('已用 '+dshCardClock(spent)))),left!==null&&h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.185d6824", { p0: dshCardClock(left) }) : ('约剩 '+dshCardClock(left))))));
  })();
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
function stageWidgetOnlyPack(pack) {
  if(pack?.counts){const kinds=Object.keys(pack.counts).filter(kind=>pack.counts[kind]>0);return kinds.length>0&&kinds.every(kind=>kind==='widgets');}
  const manifest=pack?.manifest,assets=manifest?.assets||[];
  return !!manifest&&!(manifest.figures||[]).length&&assets.length>0&&assets.every(asset=>asset.kind==='widgets');
}
function StagePackModal({ctx,packId,kind,figureId,tab,onClose}) {
  const scope=usePackScope({binding:ctx.binding,ctx,packs:ctx.packs});
  return h(PackModal,{binding:ctx.binding,packId,initial:{kind,figureId,tab},scope,packs:ctx.packs,ctx,onPacksChanged:()=>ctx.writer.reload(),onOpenPack:(id,k,item)=>ctx.openPack(id,k,item),
    onClose:changed=>{onClose();if(changed)ctx.writer.reload();}});
}
function stageFigureRows(ctx) {
  const global=ctx.binding.globalEnabledPackIds||[],ids=globalFirst([...new Set([...ctx.ext.assetBindings.boundPackIds,...global])],global);
  return ids.flatMap(packId=>{const pack=ctx.writer.pack(packId);return (pack?.manifest.figures||[]).map(figureId=>({ref:{packId,figureId},pack,figure:pack.figures[figureId],sprites:pack.sprites}));});
}
function stageFigure(ctx,key) {
  return stageFigureRows(ctx).find(row=>key&&typeof key==='object'?row.ref.packId===key.packId&&row.ref.figureId===key.figureId:row.ref.packId+'/'+row.ref.figureId===key)||{};
}
function StageAvatar({ctx,alias,className='ap-avatar'}) {
  const info=stageFigure(ctx,alias),figure=info.figure;
  return h(FigureCastFace,{binding:ctx.binding,packId:info.ref?.packId,pack:info.pack,figure,sprites:info.sprites,avatar:figure&&figureAvatar(figure,info.sprites),label:figure?.name||'',className,frame:'face'});
}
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
function stageGreenPackIds(ctx) {
  const global=ctx.binding.globalEnabledPackIds||[];
  return ctx.ext.assetBindings.boundPackIds.filter(id=>!global.includes(id)&&ctx.writer.pack(id)?.manifest);
}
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
// the one 读音词典 — global reading presets editor in 配音 (self-contained for tests/stage-readings-editor.test.mjs).
const READING_WARNINGS={LATIN_ASSUMED_EN:(globalThis.__dshTavernT?.("stageAssetPackCardUi.e39f0d5f") ?? "已按英语处理；拼音或日语罗马字可修改语言"),AMBIGUOUS_READING:(globalThis.__dshTavernT?.("stageAssetPackCardUi.55fa09dc") ?? "自动识别可能不准确，可修改语言")};
const READING_ERRORS={REVISION_CONFLICT:(globalThis.__dshTavernT?.("stageAssetPackCardUi.1816600f") ?? "内容已在别处修改，已重新载入"),DUPLICATE_READING_FORM:(globalThis.__dshTavernT?.("stageAssetPackCardUi.fd94f77b") ?? "这个写法已经有读音了"),INVALID_READINGS:(globalThis.__dshTavernT?.("stageAssetPackCardUi.00162a3a") ?? "写法或读音无效"),
  DUPLICATE_PRESET_NAME:(globalThis.__dshTavernT?.("stageAssetPackCardUi.88783625") ?? "已有同名预设"),INVALID_PRESET_NAME:(globalThis.__dshTavernT?.("stageAssetPackCardUi.174bac1a") ?? "预设名称无效"),LAST_PRESET:(globalThis.__dshTavernT?.("stageAssetPackCardUi.909a7792") ?? "至少保留一个预设"),PRESET_LIMIT:(globalThis.__dshTavernT?.("stageAssetPackCardUi.5fdfe35d") ?? "预设数量已达上限"),PRESET_NOT_FOUND:(globalThis.__dshTavernT?.("stageAssetPackCardUi.231dfd26") ?? "预设不存在，已重新载入"),UNKNOWN_FIELD:(globalThis.__dshTavernT?.("stageAssetPackCardUi.52b1fb18") ?? "不是有效的读音预设文件"),
  BODY_TOO_LARGE:(globalThis.__dshTavernT?.("stageAssetPackCardUi.dc17e7bb") ?? "文件太大，无法导入"),REQUEST_FAILED:(globalThis.__dshTavernT?.("modLibrary.51d3cb57") ?? "操作失败，请重试")};
const READING_ROW=36, READING_VIEW=12, READING_OVERSCAN=8;
const readingLanguageName=id=>VOICE_LANGUAGES.find(([k])=>k===id)?.[1]||id||(globalThis.__dshTavernT?.("common.4afad877") ?? "自动");
const readingWarning=entry=>entry.languageOverride||!entry.warnings?.length?'':READING_WARNINGS[entry.warnings[0]]||READING_WARNINGS.AMBIGUOUS_READING;
const readingForms=entry=>entry.forms.join('，');
const readingInput=e=>({forms:e.forms,reading:e.reading,...(e.languageOverride?{languageOverride:e.languageOverride}:{})});
const readingErrorText=e=>e instanceof SyntaxError?(globalThis.__dshTavernT?.("stageAssetPackCardUi.52b1fb18") ?? "不是有效的读音预设文件"):READING_ERRORS[e?.code||e?.message]||errorText(e);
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
function ReadingsEditor({call}) { return h(ReadingPresetsEditor,{call}); }
function ReadingPresetsEditor({call}) {
  const [list,setList]=React.useState(null),[preset,setPreset]=React.useState(null),[loadError,setLoadError]=React.useState('');
  const [error,setError]=React.useState(''),[saving,setSaving]=React.useState(''),[query,setQuery]=React.useState('');
  const [naming,setNaming]=React.useState(null),[confirm,setConfirm]=React.useState(false),[busy,setBusy]=React.useState(false);
  const [adding,setAdding]=React.useState(false),[draft,setDraft]=React.useState({forms:'',reading:''});
  const [reveal,setReveal]=React.useState(null),[note,setNote]=React.useState(null),[merging,setMerging]=React.useState(null);
  React.useEffect(()=>{if(!reveal)return;const timer=setTimeout(()=>{if(live.current)setReveal(null);},2400);return()=>clearTimeout(timer);},[reveal]);
  const current=React.useRef(null),queue=React.useRef(Promise.resolve()),formsRef=React.useRef(null),readingRef=React.useRef(null),picker=React.useRef(null),live=React.useRef(true);
  React.useEffect(()=>()=>{live.current=false;},[]);
  const show=next=>{current.current=next;if(live.current)setPreset(next);};
  const syncSummary=(id,count,revision)=>setList(l=>l&&{...l,presets:l.presets.map(x=>x.id===id?{...x,count,revision}:x)});
  const cancelAdd=()=>{setAdding(false);setDraft({forms:'',reading:''});};
  const run=task=>{const next=queue.current.then(task,task);queue.current=next.catch(()=>{});return next;};
  const load=async()=>{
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
      if(live.current){syncSummary(p.id,entries.length,r.revision);setSaving('saved');setError('');setNote(null);}
      return op==='add'?r.entry:true;
    }catch(e){await fail(e);return false;}
  });
  const restore=async entry=>{const added=await edit('add',null,readingInput(entry));if(added&&live.current)setReveal(added);};
  const rowActions=React.useRef(null);
  if(!rowActions.current)rowActions.current={onSave:(entry,input)=>{edit('set',entry,input);},
    onRemove:async entry=>{if(await edit('remove',entry)&&live.current)setNote({text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.e6cdeb59", { p0: readingForms(entry) }) : ('已删除「'+readingForms(entry)+'」')),action:(globalThis.__dshTavernT?.("common.9fcefd8d") ?? "撤销"),onAction:()=>restore(entry)});}};
  const {onSave,onRemove}=rowActions.current;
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
      const term=query.trim().toLowerCase();if(term&&!(added.forms.join('\n')+'\n'+added.reading).toLowerCase().includes(term))setQuery('');
    }
    return false;
  }
  async function countMerge(){
    const p=current.current;
    try{const r=await call('mergeReadings',{id:p.id,expectedRevision:p.revision,dryRun:true});if(!live.current)return;
      if(r.removed)setMerging({...r,before:p.entries.length});else setNote({text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.1f90f0a4") ?? "没有读音相同的条目")});setError('');}
    catch(e){await fail(e);}
  }
  const runMerge=()=>run(async()=>{
    const p=current.current,r=await call('mergeReadings',{id:p.id,expectedRevision:merging.revision,dryRun:false}),value=await call('readingPreset',{id:p.id});
    if(!live.current)return;show(value);syncSummary(p.id,r.count,r.revision);
    setNote({text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.88ac7298", { p0: r.count }) : ('已合并为 '+r.count+' 条'))});setError('');
  });
  const entries=preset?.entries;
  const term=(React.useDeferredValue||(v=>v))(query).trim().toLowerCase(),memo=React.useRef({});
  if(!memo.current.haystack||memo.current.entries!==entries)memo.current={entries,haystack:entries?entries.map(e=>(e.forms.join('\n')+'\n'+e.reading).toLowerCase()):[]};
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
      h(InlineAdd,{open:adding,onOpen:()=>setAdding(true),onCancel:cancelAdd,
          className:'ap-readings-row is-new',tileClassName:'fork-readings-add',inputClassName:'fork-inline-add-input fork-readings-input',inputRef:formsRef,
          label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.6adc2564") ?? "新写法"),addLabel:(globalThis.__dshTavernT?.("stageAssetPackCardUi.835bb815") ?? "添加读音"),placeholder:(globalThis.__dshTavernT?.("stageAssetPackCardUi.4e010a33") ?? "写法，多个用逗号分开"),value:draft.forms,onChange:forms=>setDraft(d=>({...d,forms})),
          onConfirm:()=>{if(draft.reading.trim())return addDraft();readingRef.current?.focus?.();return false;}},
        h('span',{className:'ap-reading-arrow','aria-hidden':true},'→'),
        h(InlineAdd,{open:true,bare:true,inputRef:readingRef,inputClassName:'fork-inline-add-input fork-readings-input',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.64cf9edd") ?? "新读音"),placeholder:(globalThis.__dshTavernT?.("stageAssetPackCardUi.8cf7de9b") ?? "读音"),value:draft.reading,
          onChange:reading=>setDraft(d=>({...d,reading})),onConfirm:addDraft,onCancel:cancelAdd}),
        h(Button,{primary:true,className:'ap-reading-add-confirm',disabled:saving==='saving'||undefined,onClick:addDraft},(globalThis.__dshTavernT?.("common.94191ce2") ?? "添加")),
        h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("common.5e115ca3") ?? "取消添加"),className:'ap-reading-add-cancel',onClick:cancelAdd})),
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
// the card export helpers of 「素材包」 — pack byte size formatting.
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
// 「提示词」 — verbatim prompt inspection for 正文模型, 导演模型, and 判断模型.
const DIRECTOR_PROMPT_ROWS=[['card',(globalThis.__dshTavernT?.("stageAssetPackCardUi.45512324") ?? "人物卡上下文")],['protocol',(globalThis.__dshTavernT?.("stageAssetPackCardUi.b4f3ea67") ?? "导演职责与协议")],['commands',(globalThis.__dshTavernT?.("stageAssetPackCardUi.2a5ee225") ?? "导演指令")],['styles',(globalThis.__dshTavernT?.("common.7112d0ef") ?? "演出风格")],['catalogue',(globalThis.__dshTavernT?.("assetCatalogue.67814344") ?? "素材清单")],['story',(globalThis.__dshTavernT?.("contextWindowModel.cbeffbe8") ?? "剧情")],['mods',(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组")],['guidance',(globalThis.__dshTavernT?.("stageAssetPackCardUi.392cd665") ?? "演出指引")],['request',(globalThis.__dshTavernT?.("stageAssetPackCardUi.e4a516cc") ?? "临时要求")],['tool',(globalThis.__dshTavernT?.("requestContext.8089ce21") ?? "工具定义")],['frame',(globalThis.__dshTavernT?.("stageAssetPackCardUi.4d40b465") ?? "拼接与封装")]];
const MOD_PROMPT_ROLES={commands:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a7b74927") ?? "命令说明"),candidates:(globalThis.__dshTavernT?.("stageAssetPackCardUi.3ece751d") ?? "候选素材"),state:(globalThis.__dshTavernT?.("common.045859e7") ?? "当前状态"),context:(globalThis.__dshTavernT?.("stageAssetPackCardUi.d9aa9fe0") ?? "上下文"),rules:(globalThis.__dshTavernT?.("stageAssetPackCardUi.84bd36a8") ?? "使用规则")};
const PROMPT_PIECE_NAMES={director:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b4f3ea67") ?? "导演职责与协议"),role:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b4f3ea67") ?? "导演职责与协议"),task:(globalThis.__dshTavernT?.("stageAssetPackCardUi.60849fa7") ?? "导演协议"),'incremental-task':(globalThis.__dshTavernT?.("stageAssetPackCardUi.d322a9ce") ?? "本次任务参数"),'sound-rules':(globalThis.__dshTavernT?.("stageAssetPackCardUi.1559ede9") ?? "声音规则"),'widget-rules':(globalThis.__dshTavernT?.("stageAssetPackCardUi.34ef7a38") ?? "模组规则"),'phone-rules':(globalThis.__dshTavernT?.("stageAssetPackCardUi.875e101c") ?? "手机短信规则"),
  'command-guidance':(globalThis.__dshTavernT?.("stageAssetPackCardUi.66015c1a") ?? "指令说明"),'allowed-commands':(globalThis.__dshTavernT?.("stageAssetPackCardUi.7cd0b088") ?? "本轮可用指令列表"),'stage-assets-lead':(globalThis.__dshTavernT?.("stageAssetPackCardUi.584dc300") ?? "素材清单说明"),'admission-command-guidance':(globalThis.__dshTavernT?.("stageAssetPackCardUi.42dd4ecc") ?? "本轮可用指令"),performances:(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"),'performance-combinations':(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"),'style.lead':(globalThis.__dshTavernT?.("stageAssetPackCardUi.d6a248a0") ?? "引导语"),'command-schema':(globalThis.__dshTavernT?.("stageAssetPackCardUi.682a0006") ?? "指令参数格式"),'tool-frame':(globalThis.__dshTavernT?.("stageAssetPackCardUi.6dbfa1d4") ?? "提交工具"),
  'actors.constant':(globalThis.__dshTavernT?.("stageAssetPackCardUi.dd816f00") ?? "常驻人物"),'actors.turn':(globalThis.__dshTavernT?.("stageAssetPackCardUi.a184cb1f") ?? "本轮人物"),actors:(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),outfits:(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装"),roster:(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),'phone-roster':(globalThis.__dshTavernT?.("stageAssetPackCardUi.f7d3653a") ?? "手机联系人"),contacts:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f7d3653a") ?? "手机联系人"),'widget-catalogue':(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"),scenes:(globalThis.__dshTavernT?.("common.b13d33a5") ?? "背景"),music:'BGM',sfx:(globalThis.__dshTavernT?.("common.505e64c2") ?? "音效"),looks:(globalThis.__dshTavernT?.("common.be1ce2e0") ?? "滤镜"),
  'cue-guidance':(globalThis.__dshTavernT?.("stageAssetPackCardUi.b31c5252") ?? "场景提示"),'music-state':(globalThis.__dshTavernT?.("stageAssetPackCardUi.29939e96") ?? "音乐状态"),'state-hints':(globalThis.__dshTavernT?.("stageAssetPackCardUi.1fd9efb7") ?? "状态提示"),progress:(globalThis.__dshTavernT?.("stageAssetPackCardUi.6af0b717") ?? "执行反馈"),
  carried:(globalThis.__dshTavernT?.("stageAssetPackCardUi.68b1153b") ?? "沿用的舞台状态"),state:(globalThis.__dshTavernT?.("stageAssetPackCardUi.68b1153b") ?? "沿用的舞台状态"),reply:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f2028600") ?? "本轮正文"),paragraphs:(globalThis.__dshTavernT?.("stageAssetPackCardUi.f2028600") ?? "本轮正文"),backlog:(globalThis.__dshTavernT?.("stageAssetPackCardUi.07215487") ?? "前文"),messages:(globalThis.__dshTavernT?.("stageAssetPackCardUi.9328f1c0") ?? "剧情与素材"),guidance:(globalThis.__dshTavernT?.("stageAssetPackCardUi.ca55f0b7") ?? "本次临时要求"),tools:(globalThis.__dshTavernT?.("stageAssetPackCardUi.bf91bd4c") ?? "提交工具的参数格式"),'tool-schema':(globalThis.__dshTavernT?.("stageAssetPackCardUi.bf91bd4c") ?? "提交工具的参数格式"),
  'stable-prefix':(globalThis.__dshTavernT?.("stageAssetPackCardUi.84d41061") ?? "角色设定与常驻世界书"),worldbook:(globalThis.__dshTavernT?.("stageAssetPackCardUi.afdb3de2") ?? "本轮触发的世界书"),'foreground-reads':(globalThis.__dshTavernT?.("stageAssetPackCardUi.8212bea1") ?? "正文查阅过的世界书"),dynamic:(globalThis.__dshTavernT?.("stageAssetPackCardUi.938a70a1") ?? "指南与当前变量"),'card-system':(globalThis.__dshTavernT?.("stageAssetPackCardUi.b4f35369") ?? "人物卡系统指令"),'card-post-history':(globalThis.__dshTavernT?.("stageAssetPackCardUi.495544f7") ?? "人物卡后置指令")};
const PROMPT_ROW_OF={'command-guidance':'commands','allowed-commands':'guidance','admission-command-guidance':'guidance',performances:'guidance','cue-guidance':'story','music-state':'story','state-hints':'story',carried:'story',state:'story',reply:'story',paragraphs:'story',backlog:'story',messages:'story',progress:'story',
  tools:'tool','tool-schema':'tool',guidance:'request',outfits:'catalogue',roster:'catalogue','phone-roster':'catalogue',contacts:'catalogue','widget-catalogue':'catalogue',scenes:'catalogue',music:'catalogue',sfx:'catalogue',looks:'catalogue',
  'stable-prefix':'card',worldbook:'card','foreground-reads':'card',dynamic:'card','card-system':'card','card-post-history':'card'};
const promptTokens=value=>Number.isSafeInteger(value)&&value>=0?value:null;
const promptSum=items=>items.every(item=>item.tokens!==null)?items.reduce((sum,item)=>sum+item.tokens,0):null;
const promptTokenText=value=>value===null?'':(globalThis.__dshTavernT ? globalThis.__dshTavernT("requestContext.502e09db", { p0: value.toLocaleString('en-US') }) : ('约 '+value.toLocaleString('en-US')+' tokens'));
const promptBytes=text=>new TextEncoder().encode(String(text??'')).length;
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
function directorPieceName(key,text,title) {
  if(/^style\.(card|player)\./.test(key))return typeof title==='string'&&title?title:(globalThis.__dshTavernT?.("common.7112d0ef") ?? "演出风格");
  if(/^catalogue\./.test(key))return '';
  if(/^catalogue-digest-/.test(key))return (globalThis.__dshTavernT?.("stageAssetPackCardUi.7f6d4982") ?? "分类摘要");
  return PROMPT_PIECE_NAMES[key]||(globalThis.__dshTavernT?.("stageAssetPackCardUi.eb401e2f") ?? "其他内容");
}
function catalogueGroup(key) {
  let m=/^catalogue\.([^.]+)\./.exec(key);if(m)return m[1];
  m=/^catalogue-digest-(.+)$/.exec(key);if(m)return kinds[m[1]]?m[1]:m[1]==='scenes'?'backgrounds':'other';
  if(/^actors(\.|$)/.test(key)||['outfits','roster','phone-roster'].includes(key))return 'figures';
  return {'widget-catalogue':'widgets',contacts:'widgets',scenes:'backgrounds',music:'music',sfx:'sfx',looks:'looks'}[key]||'other';
}
const promptPieceKind=(row,key)=>row==='catalogue'?catalogueGroup(key):key==='performances'?'performances':null;
function directorSectionPieces(result) {
  return (Array.isArray(result?.sections)?result.sections:[]).filter(Boolean).map(item=>{
    const key=String(item.key||''),text=typeof item.text==='string'?item.text:item.text==null?'':JSON.stringify(item.text),kind=item.source?.kind,row=directorPromptRow(key);
    const packIds=item.source?.packId?[item.source.packId]:Array.isArray(item.source?.packs)?item.source.packs.filter(id=>typeof id==='string'):[];
    const mod=kind==='mod'?{modId:typeof item.source.modId==='string'?item.source.modId:'',modName:typeof item.source.name==='string'&&item.source.name?item.source.name:(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"),role:MOD_PROMPT_ROLES[item.source.role]?item.source.role:''}:null;
    return {key,row,name:mod?[mod.modName,MOD_PROMPT_ROLES[mod.role]].filter(Boolean).join(' · '):directorPieceName(key,text,item.title),...mod,kind,packIds,assetId:typeof item.source?.assetId==='string'?item.source.assetId:undefined,packKind:promptPieceKind(row,key),placement:item.source?.placement,tokens:promptTokens(item.tokens),text};
  });
}
const promptRowName=id=>DIRECTOR_PROMPT_ROWS.find(([key])=>key===id)?.[1]||(globalThis.__dshTavernT?.("stageAssetPackCardUi.eb401e2f") ?? "其他内容");
function promptRowsOf(pieces,order) {
  const rows=new Map();
  for(const piece of pieces){if(!rows.has(piece.row))rows.set(piece.row,[]);rows.get(piece.row).push(piece);}
  return [...rows].sort(([a,ap],[b,bp])=>order(a,ap)-order(b,bp)).map(([id,own])=>({id,name:promptRowName(id),kinds:own.map(piece=>piece.kind),tokens:promptSum(own),
    bytes:own.reduce((sum,piece)=>sum+(piece.bytes??promptBytes(piece.text)),0),pieces:own}));
}
function directorPromptRows(result) {
  const rank=id=>DIRECTOR_PROMPT_ROWS.findIndex(([key])=>key===id);
  return promptRowsOf(directorSectionPieces(result).filter(piece=>piece.text||piece.row!=='commands'),rank);
}
function commandSchemaLists(value,found=[]) {
  if(Array.isArray(value)){for(const item of value)commandSchemaLists(item,found);return found;}
  if(!value||typeof value!=='object')return found;
  for(const [key,item] of Object.entries(value)){
    if((key==='oneOf'||key==='anyOf')&&Array.isArray(item)&&item.length&&item.every(entry=>typeof entry?.properties?.op?.const==='string'))found.push(item);
    else commandSchemaLists(item,found);
  }
  return found;
}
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
  const unplaced=[],sectionPieces=directorSectionPieces(result),pieces=sectionPieces.filter(piece=>piece.row!=='tool');
  for(const piece of [...pieces].sort((a,b)=>b.text.length-a.text.length)){
    if(!piece.text)continue;
    const turn=piece.placement==='turn'||piece.kind==='turn'||piece.kind==='request'||Object.hasOwn(PROMPT_ANCHORS,piece.key);
    let placed=false;
    for(const at of turn?['user','system']:['system','user'])for(const place of places)if(!placed&&place.at===at){
      const start=find(place,piece.text,PROMPT_ANCHORS[piece.key]);if(start>=0){place.claims.push({start,end:start+piece.text.length,piece});placed=true;}}
    if(!placed)unplaced.push(piece.key);
  }
  const tools=places.find(place=>place.at==='tools'),mods=[];
  for(const piece of sectionPieces)if(piece.kind==='mod'&&piece.modId){let mod=mods.find(row=>row.modId===piece.modId);if(!mod)mods.push(mod={modId:piece.modId,modName:piece.modName,commands:{}});if(piece.role==='commands')mod.commands[piece.key]=piece.text;}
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
  all.sort((a,b)=>a.place-b.place||a.offset-b.offset);
  const firstUse=new Map();all.forEach((piece,index)=>{if(!firstUse.has(piece.row))firstUse.set(piece.row,index);});
  const rows=promptRowsOf(all,id=>id==='frame'?Infinity:firstUse.get(id));
  const toolRow=rows.find(row=>row.id==='tool');if(toolRow&&Array.isArray(result.tools))toolRow.tools=result.tools;
  const frame=rows.find(row=>row.id==='frame');if(frame){frame.layout=layout.sort((a,b)=>a.place-b.place||(a.envelope?-1:0)-(b.envelope?-1:0));frame.overview=promptOverview(places,all);}
  const schema=all.find(piece=>piece.key==='command-schema');if(schema){schema.choices=promptChoices(all);schema.described=Array.isArray(result.commands)?result.commands:[];}
  const bytes={system:promptBytes(result.system),messages:promptBytes(json),tools:tools?promptBytes(tools.text):0};
  return {rows,unplaced,bytes:{...bytes,total:bytes.system+bytes.messages+bytes.tools},covered:rows.reduce((sum,row)=>sum+row.bytes,0)};
}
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
function promptChoices(pieces) {
  const out={},unread=new Set(),add=(kind,label)=>(out[kind]||(out[kind]=[])).push(label);
  for(const piece of pieces){
    if(piece.row!=='catalogue'&&piece.key!=='performances')continue;
    const kind=piece.key==='performances'?'performances':catalogueGroup(piece.key),entries=catalogueEntries(piece.text);
    if(!entries){unread.add(kind);continue;}
    for(const entry of entries){add(kind,entry.label||entry.ref);if(kind==='figures')for(const item of entry.variants)add('outfits',item.label||item.key);}
  }
  for(const kind of unread)delete out[kind];
  return {byKind:out,unread:[...unread]};
}
function promptHandleNames(pieces) {
  const names={};
  for(const piece of pieces)if(piece.row==='catalogue')for(const entry of catalogueEntries(piece.text)||[])if(entry.ref&&entry.label)names[entry.ref]=entry.label;
  return names;
}
const stagePackName=(ctx,id)=>ctx?.packs?.find(pack=>pack.manifest?.id===id)?.manifest.name||(globalThis.__dshTavernT?.("assetPackUi.63250061") ?? "缺失的素材包");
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
function promptSources(ctx,pieces) {
  const ids=promptPackIds(ctx,pieces);
  if(ids.length)return promptPackScope(ctx,ids);
  const scopes=new Set(pieces.map(piece=>piece.kind==='request'?'turn':piece.kind));
  const mods=[...new Set(pieces.filter(piece=>piece.kind==='mod').map(piece=>piece.modName||(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组")))];
  const owners=[...mods,...(scopes.has('engine')?[(globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局")]:[]),...(scopes.has('card')?[(globalThis.__dshTavernT?.("common.a03a7ec9") ?? "本卡")]:[]),...(scopes.has('pack')?[(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包")]:[]),...(scopes.has('turn')?[(globalThis.__dshTavernT?.("stageAssetPackCardUi.8214e43d") ?? "本轮")]:[])].join('、');
  return {owners,ownersTitle:owners};
}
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
  const sent=new Set((story?.parts||[]).map(part=>part.text)),user=story?.userName||(globalThis.__dshTavernT?.("common.5630b886") ?? "你");
  for(const entry of story?.entries||[]){const text=String(entry.text||'').split('{{user}}').join(user);if(sent.has(text))continue;sent.add(text);
    rows.push({id:'entry:'+rows.length,name:String(entry.comment||(globalThis.__dshTavernT?.("stageAssetPackCardUi.8555fe52") ?? "对白格式")).replace(/（由「对话气泡」设置维护）$/,''),owners:entry.bookName||(globalThis.__dshTavernT?.("stageAssetPackCardUi.cbef3fd2") ?? "本卡世界书"),
      tokens:promptTokenEstimate(text),recalled:!entry.constant,leftover:true,pieces:[{text,tokens:promptTokenEstimate(text)}]});}
  return rows;
}
function promptWithStyles(rows) {
  const next=[...rows],after=(id,anchors)=>{if(next.some(row=>row.id===id))return;const at=anchors.map(key=>next.findIndex(row=>row.id===key)).find(index=>index>=0);
    next.splice(at===undefined?0:at+1,0,{id,name:promptRowName(id),kinds:[],tokens:0,bytes:0,pieces:[]});};
  after('commands',['protocol','card']);after('styles',['commands']);
  return next;
}
const promptRunAt=(items,index)=>items[index].at&&PROMPT_AT[items[index].at]&&(index===0||items[index-1].at!==items[index].at)?h(PromptAt,{at:items[index].at}):null;
const promptJoinOr=(items,render)=>items.flatMap((item,j)=>j?[h('span',{key:'or'+j,className:'ap-cmd-or'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.30f4d7cf") ?? "或")),render(item,j)]:[render(item,j)]);
function PromptStyles({ctx,row}) {
  if(!row.pieces.length)return h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.57efddd0") ?? "没有启用的演出风格，不加入内容")});
  return row.pieces.map((piece,index)=>{
    const place=promptRunAt(row.pieces,index),packId=piece.packIds?.[0],entry=piece.key!=='style.lead'&&packId;
    const name=entry?piece.name+' · '+stagePackName(ctx,packId):piece.name;
    const jump=entry&&piece.assetId&&h('button',{type:'button',className:'ap-kind-jump','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.e1c0bbcd", { p0: piece.name }) : ('在舞台素材查看 '+piece.name)),title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.b015af53") ?? "在舞台素材查看"),onClick:()=>ctx.openPack(packId,'directions',piece.assetId)},h(Glyph,{name:'chevRight'}));
    return h('div',{key:index,className:'ap-prompt-piece'+(entry?' is-style-entry':'')},
      h('div',{className:'ap-prompt-piece-head'},place,name&&h('span',null,name),
        piece.tokens!==null&&h('span',{className:'ap-prompt-tokens',title:promptBytesTitle(piece)},promptTokenText(piece.tokens)),jump||null),
      h('pre',null,piece.text||(globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")));});
}
function PromptRaw({text}) {
  const [open,setOpen]=React.useState(false),value=text||(globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）"),long=value.length>72||value.includes('\n');
  if(!long)return h('div',{className:'ap-prompt-raw'},h('code',null,value));
  return h('button',{type:'button',className:'ap-prompt-raw is-long','aria-expanded':open,title:open?(globalThis.__dshTavernT?.("common.5d581564") ?? "收起"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.cabb83a7") ?? "展开全文"),onClick:()=>setOpen(!open)},h('code',null,value));
}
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
function pjItem(parent,[key,node]) {
  if(parent.type==='object')return {id:key,fields:node.entries};
  const own=node.entries.find(([name,item])=>['id','name'].includes(name)&&item.type==='string'&&pjShort(item));
  return own?{id:own[1].value,fields:node.entries.filter(entry=>entry!==own)}:{id:key,fields:node.entries};
}
function PromptJsonScalar({node}) { return node.type==='string'?h('span',{className:'ap-json-string'},node.value||'“”'):h('span',{className:'ap-json-raw-value'},node.raw); }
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
function PromptJson({tree}) { return h('div',{className:'ap-json'},h('div',{className:'ap-json-tree'},h(PromptJsonNode,{node:tree}))); }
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
const commandExclusive=value=>!Array.isArray(value)?[]:value.every(item=>typeof item==='string')?[value]:value.filter(item=>Array.isArray(item)&&item.every(name=>typeof name==='string'));
function commandInfo(name,mods,described) {
  const registry=typeof directorCommands!=='undefined'?directorCommands:null,def=registry?.byName?.[name];
  const about=(Array.isArray(described)?described:[]).find(row=>row?.name===name),exclusive=commandExclusive(about?about.exclusive:def?.exclusive);
  if(def){
    const group=registry.dimensionGroups?.find(([,items])=>items.some(([key])=>key===def.toggle));
    const groupName=group?(hasHan(group[0])?group[0]:group[1].map(([,label])=>label).join('、')):(globalThis.__dshTavernT?.("stageAssetPackCardUi.3250b11e") ?? "其他演出");
    return {title:hasHan(def.label)?def.label:registry.dimensions?.[def.toggle]||'',help:hasHan(def.help)?def.help:typeof def.summary==='string'?def.summary:'',
      group:groupName,rank:group?registry.dimensionGroups.indexOf(group):100,refs:schemaObject(def.refs)?def.refs:{},actors:commandActorFields(def),toggle:def.toggle,exclusive};
  }
  const list=Array.isArray(mods)?mods:[],owner=typeof about?.mod?.id==='string'&&about.mod.id?about.mod.id:'';
  const mod=list.find(row=>row.modId===owner)||(!owner?list.filter(row=>String(name).startsWith('mod.'+row.modId+'.')).sort((a,b)=>b.modId.length-a.modId.length)[0]:null);
  const summary=typeof about?.summary==='string'?about.summary:'';
  const modName=typeof about?.mod?.name==='string'&&about.mod.name.trim()?about.mod.name.trim():mod?.modName&&mod.modName!=='模组'?mod.modName:'';
  if(owner||mod)return {title:modName||(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"),help:mod?.commands?.[name]||mod?.commands?.['mod.'+mod.modId+'.'+about?.mod?.commandId]||summary,group:modName?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.c8260c0b", { p0: modName }) : ('模组 · '+modName)):(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"),rank:200,refs:{},actors:new Set(),exclusive};
  return {title:'',help:summary,group:(globalThis.__dshTavernT?.("sidebarStart.1a26edf9") ?? "其他"),rank:300,refs:{},actors:new Set(),exclusive};
}
const countText=(lo,hi)=>lo!==null&&hi!==null?(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.671f3b57", { p0: lo===hi?lo:lo+'–'+hi }) : ((lo===hi?lo:lo+'–'+hi)+' 个')):lo!==null?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.dca28d79", { p0: lo }) : ('≥'+lo+' 个')):hi!==null?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.d0ece87d", { p0: hi }) : ('≤'+hi+' 个')):(globalThis.__dshTavernT?.("stageAssetPackCardUi.3f18f986") ?? "多个");
const commandKinds={...kinds,outfits:(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装")};
const rangeText=(lo,hi,none)=>lo!==null&&hi!==null?lo+'–'+hi:lo!==null?'≥'+lo:hi!==null?'≤'+hi:none;
function commandArg(name,s,info) {
  const list=s.type==='array'&&schemaObject(s.items),item=list?s.items:s;
  const asset=info.refs?.[name]||(name===info.toggle&&commandKinds[name+'s']?name+'s':'');
  if(asset)return {type:'asset',kind:asset,list};
  if(info.actors?.has(name)||isActorRef(item))return {type:'asset',kind:'figures',actor:true,list};
  const variants=schemaVariants(item);
  if(Object.hasOwn(item,'const')||Array.isArray(item.enum)||variants.length&&!variants.some(variant=>schemaOpList(variant)||schemaOp(variant)))return {type:'set',list};
  const type=Array.isArray(item.type)?item.type.find(value=>value!=='null'):item.type;
  return {type:type==='boolean'?'flag':type==='integer'||type==='number'?'number':type==='string'?'text':'other',list};
}
function commandArgNamed(op,arg,args) {
  if(arg.type!=='set'&&arg.type!=='asset')return true;
  if(op.split('.').includes(arg.name)||args.length<2)return false;
  return arg.type==='set'||args.filter(other=>other.type==='asset'&&other.kind===arg.kind).length>1;
}
function CommandAsset({arg,count,choices}) {
  const label=arg.actor?(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"):commandKinds[arg.kind]||arg.kind;
  const known=choices&&!choices.unread.includes(arg.kind),list=known?choices.byKind[arg.kind]||[]:null;
  const text=label+(list&&!arg.actor?' '+list.length:'')+(arg.list?' · '+count:'');
  if(!list)return h('span',{className:'ap-cmd-asset'},text);
  return h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.3a9b699b", { p0: label }) : (label+' 可选项')),className:'ap-cmd-asset-anchor',limit:280,trigger:({open,toggle})=>h('button',{type:'button',className:'ap-cmd-asset','aria-haspopup':'menu','aria-expanded':open,onClick:toggle},text),
    content:()=>list.length?list.map((value,i)=>h('div',{key:i,role:'menuitem',tabIndex:-1,className:'ap-menu-item ap-cmd-choice'},value)):h('div',{className:'ap-menu-item ap-cmd-choice is-empty'},(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.5cc2c358", { p0: label }) : ('本轮没有可选的'+label)))});
}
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
      groups.map((members,i)=>members.length>1?h('span',{key:i,className:'ap-cmd-alt'},promptJoinOr(members,one)):one(members[0]))));
}
function CommandLine({schema,info,choices}) {
  const op=schemaOpName(schema),verb=op.includes('.')?op.slice(op.lastIndexOf('.')+1):op;
  const hover=[op,info.title].filter(Boolean).join(' · ')+(info.help?'\n'+info.help:'');
  return h('div',{className:'ap-cmd-line'},h('code',{className:'ap-cmd-verb',title:hover,'aria-label':hover},verb),h(CommandArgs,{op,schema,info,choices}));
}
const promptParse=text=>{try{return JSON.parse(text);}catch(_){return undefined;}};
function PromptRawToggle({raw,onChange}) {
  return h('button',{type:'button',className:'ap-schema-toggle','aria-pressed':raw,onClick:e=>{e.stopPropagation();onChange(!raw);}},(globalThis.__dshTavernT?.("stageAssetPackCardUi.46145cd3") ?? "查看原文"));
}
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
function promptToolDefs(row) {
  const tools=Array.isArray(row.tools)?row.tools:promptParse(row.pieces.find(piece=>piece.key==='tools')?.text??'');
  const defs=Array.isArray(tools)?tools.map(tool=>schemaObject(tool?.function)?tool.function:tool):[];
  return defs.length&&defs.every(def=>schemaObject(def)&&typeof def.name==='string'&&schemaObject(def.parameters))?defs:null;
}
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
        promptJoinOr(item.variants,(variant,j)=>h(ToolVariant,{key:j,s:variant})))):
        h(CommandArgs,{op:'',schema:item.schema,info:TOOL_INFO})))))))));
}
function PromptText({text,items,raw}) {
  const tree=React.useMemo(()=>items||raw?null:promptJson(text),[text,items,raw]);
  if(items)return h(PromptOps,{items,raw});
  return tree?h(PromptJson,{tree}):h('pre',null,text||(globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）"));
}
const PROMPT_AT={system:(globalThis.__dshTavernT?.("common.1a1f6dff") ?? "系统"),user:(globalThis.__dshTavernT?.("stageAssetPackCardUi.0cfbbe80") ?? "本轮消息"),tools:(globalThis.__dshTavernT?.("common.a72ef18d") ?? "工具")};
const PROMPT_AT_HELP={system:(globalThis.__dshTavernT?.("stageAssetPackCardUi.52795825") ?? "系统：每轮不变的固定说明，放在缓存前缀里，可以命中缓存。"),user:(globalThis.__dshTavernT?.("stageAssetPackCardUi.90238754") ?? "本轮消息：每轮单独发给模型的当轮信息，放在缓存前缀之外，不影响缓存命中。"),
  tools:(globalThis.__dshTavernT?.("stageAssetPackCardUi.193d006e") ?? "工具：模型可以调用的工具和参数格式，每轮不变，放在缓存前缀里。")};
function PromptAt({at}) {
  if(!PROMPT_AT[at])return null;
  return h('span',{className:'ap-prompt-at-tag'},h('span',{className:'ap-prompt-at'},PROMPT_AT[at]),h(Help,{text:PROMPT_AT_HELP[at],label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: PROMPT_AT[at] }) : (PROMPT_AT[at]+' 说明'))}));
}
const promptBytesTitle=piece=>(piece.bytes??promptBytes(piece.text)).toLocaleString('en-US')+' B';
const promptStr=value=>typeof value==='string'?value:undefined;
const CATALOGUE_FIELDS=new Set(['label','name','ref','id','directorNote','guidance','description','variants','outfits','focus']);
const CATALOGUE_VARIANT_FIELDS=new Set(['key','id','label','name','description','guidance','directorNote']);
function catalogueEntry(value,handle) {
  if(!schemaObject(value))return null;
  const label=promptStr(value.label)??promptStr(value.name),ref=handle??promptStr(value.ref)??promptStr(value.id);
  if(label===undefined&&ref===undefined||Object.hasOwn(value,'defaultVariant'))return null;
  const table=value.variants;
  if(table!==undefined&&(!schemaObject(table)||Object.keys(table).some(key=>!['default','entries'].includes(key))||typeof table.default!=='string'||!Array.isArray(table.entries)||!table.entries.length||!table.entries.every(item=>schemaObject(item)&&typeof item.id==='string'&&typeof item.name==='string'&&Object.keys(item).every(key=>['id','name'].includes(key)))||new Set(table.entries.map(item=>item.id)).size!==table.entries.length||!table.entries.some(item=>item.id===table.default)))return null;
  if(table!==undefined&&value.outfits!==undefined)return null;
  if(value.outfits!==undefined&&!(Array.isArray(value.outfits)&&value.outfits.every(item=>schemaObject(item)&&Object.entries(item).every(([key,field])=>CATALOGUE_VARIANT_FIELDS.has(key)&&typeof field==='string'))))return null;
  if(value.focus!==undefined&&!(Array.isArray(value.focus)&&value.focus.every(item=>schemaObject(item)&&typeof item.key==='string'&&typeof item.label==='string'&&Object.keys(item).every(key=>['key','label'].includes(key)))))return null;
  const extra=Object.entries(value).filter(([key])=>!CATALOGUE_FIELDS.has(key));
  if(extra.some(([,field])=>field&&typeof field==='object'))return null;
  const list=table?.entries??value.outfits,fallback=table?.default;
  return {label:label??'',ref:ref??'',note:promptStr(value.directorNote)??promptStr(value.guidance)??promptStr(value.description)??'',
    variants:(list||[]).map(item=>{const key=item.key??item.id??'';return {key,label:item.label??item.name??'',note:item.description??item.guidance??item.directorNote??'',fallback:fallback!==undefined&&key===fallback};}),
    extra:[...extra.map(([key,field])=>[key,typeof field==='string'?field:JSON.stringify(field)]),...(value.focus?.length?[[(globalThis.__dshTavernT?.("assetPackCgUi.07bc7861") ?? "构图焦点"),value.focus.map(item=>item.label).join('、')]]:[])]};
}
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
  const count=piece=>/^catalogue\./.test(piece.key)?1:/^actors(\.|$)/.test(piece.key)?(()=>{const value=promptParse(piece.text);return schemaObject(value)?Object.keys(value).length:1;})():0;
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
function PromptPieces({pieces,raw}) {
  const many=pieces.length>1;
  const head=(piece,place,name,tokens,end)=>(place||name||tokens!==null||end)&&h('div',{className:'ap-prompt-piece-head'},place,name&&h('span',null,name),
    tokens!==null&&h('span',{className:'ap-prompt-tokens',title:promptBytesTitle(piece)},promptTokenText(tokens)),end&&h('span',{className:'ap-prompt-head-end'},end));
  return pieces.map((piece,index)=>{const place=promptRunAt(pieces,index),name=many?piece.name:'',tokens=many?piece.tokens??null:null;
    if(piece.items)return h(SchemaPiece,{key:index,piece,head:end=>head(piece,place,name,tokens,end)});
    return h('div',{key:index,className:'ap-prompt-piece'},head(piece,place,name,tokens,null),h(PromptText,{text:piece.text,raw}));});
}
function SchemaPiece({piece,head}) {
  const [raw,setRaw]=React.useState(false);
  return h('div',{className:'ap-prompt-piece'},head(h(PromptRawToggle,{raw,onChange:setRaw})),h(PromptOps,{items:piece.items,raw,mods:piece.mods,described:piece.described,choices:piece.choices}));
}
function PromptMods({ctx,row,raw}) {
  const groups=[];
  for(const piece of row.pieces){const last=groups[groups.length-1];if(last&&last.modId===piece.modId&&last.role===piece.role&&last.at===piece.at)last.pieces.push(piece);else groups.push({modId:piece.modId,modName:piece.modName,role:piece.role,at:piece.at,pieces:[piece]});}
  return groups.map((group,index)=>{
    const place=promptRunAt(groups,index),label=group.pieces[0].name,tokens=promptSum(group.pieces);
    const bytes=group.pieces.reduce((sum,piece)=>sum+(piece.bytes??promptBytes(piece.text)),0);
    return h('div',{key:index,className:'ap-prompt-piece'},
      h('div',{className:'ap-prompt-piece-head'},place,
        ctx.openMod&&group.modId?h('button',{type:'button',className:'ap-prompt-mod-link',title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.5c4234a8", { p0: group.modName }) : (group.modName+' 设置')),onClick:()=>ctx.openMod(group.modId)},h('span',null,label),h(Glyph,{name:'chevRight'})):h('span',null,label),
        group.pieces.length>1&&h('span',{className:'ap-prompt-group-count'},group.pieces.length),
        tokens!==null&&h('span',{className:'ap-prompt-tokens',title:bytes.toLocaleString('en-US')+' B'},promptTokenText(tokens))),
      group.pieces.map((piece,i)=>h(PromptText,{key:i,text:piece.text,raw})));
  });
}
function PromptFrame({row}) {
  const line=text=>text.split('\n').flatMap((part,i)=>i?[h('span',{key:'n'+i,className:'ap-prompt-newline','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.156ab43e") ?? "换行")},'↵'),'\n',part]:[part]);
  return (row.layout||[]).map((item,index)=>h('div',{key:index,className:'ap-prompt-piece'},
    h('div',{className:'ap-prompt-piece-head'},h(PromptAt,{at:item.at}),item.envelope&&h('span',{title:item.bytes.toLocaleString('en-US')+' B'},(globalThis.__dshTavernT?.("stageAssetPackCardUi.518dd178") ?? "消息封装"))),
    h('pre',{className:'ap-prompt-outline'},item.envelope?item.text:item.segments.map((segment,i)=>segment.slot?h('span',{key:i,className:'ap-prompt-slot'},'⟨'+segment.slot+'⟩'):h(React.Fragment,{key:i},line(segment.text))))));
}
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
const promptParagraphs=value=>Array.isArray(value)&&value.length>0&&value.every(item=>schemaObject(item)&&typeof item.text==='string'&&Number.isFinite(item.at))?value:null;
const promptName=(names,value)=>typeof value==='string'&&names&&Object.hasOwn(names,value)?names[value]:null;
function PromptStory({row,raw,names}) {
  if(raw)return h(PromptPieces,{pieces:row.pieces,raw:true});
  return row.pieces.map((piece,index)=>{
    const place=promptRunAt(row.pieces,index),value=promptParse(piece.text),paragraphs=promptParagraphs(value),state=!paragraphs&&schemaObject(value)&&promptJson(piece.text);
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
function PromptRow({row,note,help,actions,extra,body,open:shown,onOpen}) {
  const [own,setOwn]=React.useState(false),id=React.useId(),noteId=React.useId(),open=shown??own,setOpen=onOpen||setOwn;
  const tokens=row.pieces.length&&Number.isSafeInteger(row.tokens)?row.tokens:null;
  return h('li',{className:'ap-prompt-row','data-open':open||undefined,'data-row':row.id},
    h('div',{className:'ap-prompt-row-head',onClick:e=>{if(promptHeadClick(e))setOpen(!open);}},
      h('span',{className:'ap-prompt-lead'},
        h('button',{type:'button',className:'ap-prompt-toggle','aria-expanded':open,'aria-controls':id,'aria-describedby':note?noteId:undefined,onClick:()=>setOpen(!open)},h(Glyph,{name:'chevRight'}),h('span',{className:'ap-prompt-name'},row.name)),
        actions?h('span',{className:'ap-prompt-actions'},actions):null,
        Number.isSafeInteger(row.count)&&h('span',{className:'ap-prompt-count'},row.count),
        tokens!==null&&h('span',{className:'ap-prompt-tokens',title:(row.bytes??row.pieces.reduce((sum,piece)=>sum+(piece.bytes??promptBytes(piece.text)),0)).toLocaleString('en-US')+' B'},promptTokenText(tokens)),
        help&&h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: row.name }) : (row.name+' 说明'))}),
        note&&h('span',{className:'ap-prompt-note',id:noteId},note),
        open&&extra?h('span',{className:'ap-prompt-head-end'},extra):null),
      row.owners&&h('span',{className:'ap-prompt-owner',title:row.ownersTitle||row.owners},row.owners)),
    open&&h('div',{id,className:'ap-prompt-body'},body||(row.pieces.length?h(PromptPieces,{pieces:row.pieces}):h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a59a52a4") ?? "不加入内容")}))));
}
const PROMPT_HEAD_CONTROLS='button,a[href],input,textarea,select,label,[role=button],[role=menu],[role=menuitem],[role=dialog],[role=tooltip],[tabindex]';
function promptHeadClick(e) {
  const target=e.target;
  if(!target||!e.currentTarget.contains(target))return false;
  const control=target.closest?.(PROMPT_HEAD_CONTROLS);
  return !control||!e.currentTarget.contains(control);
}
function PromptStage({title,help,tokens,action,children}) {
  return h('div',{className:'ap-prompt-stage'},
    h('h4',{className:'ap-prompt-stage-head'},h('span',{className:'ap-prompt-stage-title'},h('span',null,title),
      tokens!==null&&h('span',{className:'ap-section-meta ap-prompt-tokens'},promptTokenText(tokens)),h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: title }) : (title+' 说明'))}),
      action?h('span',{className:'ap-prompt-actions'},action):null)),
    children);
}
const promptIcon=(icon,label,onClick)=>h(IconButton,{icon,label,onClick});
const FIGURE_RECALL_HELP=(globalThis.__dshTavernT?.("stageAssetPackCardUi.db83644a") ?? "只列蓝灯人物，和名字或触发词出现在最近一条回复或玩家消息里（或被判断模型选中）的绿灯人物。");
function StagePrompts({ctx,prompts}) {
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
  const directorShown=promptWithStyles(directorRows).map(row=>({...row,
    ...(row.id==='styles'?promptSources(ctx,row.pieces.filter(piece=>piece.kind==='pack')):row.id==='commands'?{owners:(globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局")}:promptSources(ctx,row.pieces))}));
  const storyTokens=story?promptSum(storyRows):null,directorTokens=directorRows.length?promptSum(directorRows):ctx.active.stage?null:0;
  const judge=ctx.active.stage&&director.result?.judge?director.result.judge:null,judgeRows=judgePromptRows(judge),judgeTokens=judge?promptSum(judgeRows)??0:0;
  const confirmReset=()=>ctx.setConfirm({title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a2988e1a") ?? "恢复默认对白格式"),body:(globalThis.__dshTavernT?.("stageAssetPackCardUi.bb975bb8") ?? "自定义的对白格式和补充要求会被清除，所有卡都改用默认格式。"),confirmLabel:(globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认"),danger:true,onConfirm:()=>prompts.resetDialogue()});
  const storyActions=row=>row.leftover||row.figure==='common-roster'||(!row.figure&&row.id!=='format')?null:row.figure?promptIcon('edit',(globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.21883020", { p0: row.name }) : ('编辑 '+row.name)),()=>{const [packId,figureId]=row.figure.split('/');ctx.openPack(packId,'figures',figureId);}):
    h(React.Fragment,null,story?.custom&&promptIcon('reset',(globalThis.__dshTavernT?.("stageAssetPackCardUi.336d97ad") ?? "对白格式恢复默认"),confirmReset),promptIcon('edit',(globalThis.__dshTavernT?.("stageAssetPackCardUi.236ae1e0") ?? "编辑对白格式"),()=>ctx.openLayer(close=>prompts.dialogueEditor(close))));
  const directorActions=row=>row.id==='styles'?h(StageStyleEdit,{ctx,onError:setError}):
    ctx.onCommands&&(row.id==='commands'||row.id==='guidance'&&row.kinds.includes('engine'))?promptIcon('edit',row.id==='commands'?(globalThis.__dshTavernT?.("stageAssetPackCardUi.ad5b289c") ?? "编辑导演指令"):(globalThis.__dshTavernT?.("stageAssetPackCardUi.00c66b2a") ?? "编辑演出指引"),()=>ctx.onCommands()):null;
  const rawOf=row=>!!rawRows[row.id],rawToggle=row=>h(PromptRawToggle,{raw:rawOf(row),onChange:value=>setRawRows(before=>({...before,[row.id]:value}))});
  const readable=row=>row.id==='tool'&&!!promptToolDefs(row)||row.id==='catalogue'&&row.pieces.length>0||row.id==='frame'&&!!row.overview||row.pieces.some(piece=>!piece.items&&promptJson(piece.text));
  const names=React.useMemo(()=>wire?promptHandleNames(wire.rows.flatMap(row=>row.pieces)):{},[director.result]);
  const directorBody=row=>row.id==='tool'&&promptToolDefs(row)?h(PromptTools,{row,defs:promptToolDefs(row),raw:rawOf(row)}):row.id==='catalogue'?h(PromptCatalogue,{ctx,pieces:row.pieces,raw:rawOf(row)}):
    row.id==='mods'?h(PromptMods,{ctx,row,raw:rawOf(row)}):row.id==='styles'?h(PromptStyles,{ctx,row}):row.id==='story'?h(PromptStory,{row,raw:rawOf(row),names}):
    row.id==='frame'&&row.overview?(rawOf(row)?h(PromptFrame,{row}):h(PromptMap,{blocks:row.overview})):row.pieces.length?h(PromptPieces,{pieces:row.pieces,raw:rawOf(row)}):null;
  const body=!ctx.active.stage?h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.4ef16f10") ?? "舞台模式关闭，导演不运行"),icon:'off'}):
    director.error?h(ErrorBox,{error:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackCardUi.3e8b4a8f", { p0: director.error }) : ('读取导演提示词失败（'+director.error+'）')),reload:refresh}):
    !director.result?h(Loading,{shape:'fields',count:4}):
    h(React.Fragment,null,h('ul',{className:'ap-prompt-rows','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.4ea40eab") ?? "导演提示词")},directorShown.map(row=>h(PromptRow,{key:row.id,row,
        actions:directorActions(row),extra:readable(row)?rawToggle(row):null,body:directorBody(row)}))),
      !directorRows.length&&h(EmptyState,{compact:true,noun:(globalThis.__dshTavernT?.("common.a0d95bc3") ?? "正文")}));
  return h(StageSection,{title:STAGE_PROMPTS_TITLE,className:'ap-prompt-section',help:STAGE_PROMPTS_HELP,defaultFolded:true,onFold,focusToggle,
      action:h(IconButton,{icon:'refresh',label:(globalThis.__dshTavernT?.("stageAssetPackCardUi.7648f7b1") ?? "重新读取提示词"),disabled:director.loading,onClick:refresh})},
    h(PromptStage,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.ce8b98cf") ?? "正文模型"),tokens:storyTokens,help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.d4d522ff") ?? "这里只列正文实际使用的舞台能力快照，会话开始和压缩后首轮更新，其余回合保持不变。")},
      !story?h(Loading,{shape:'fields',count:4}):!storyRows.length?h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.a5c0070a") ?? "对话气泡关闭，不加入内容"),icon:'off'}):
      h('ul',{className:'ap-prompt-rows','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.39a7c0aa") ?? "正文模型提示词")},storyRows.map(row=>h(PromptRow,{key:row.id,row,
        note:row.leftover?(globalThis.__dshTavernT?.("stageAssetPackCardUi.735e9a6c") ?? "旧条目"):null,help:row.figure&&row.recalled&&!row.leftover?FIGURE_RECALL_HELP:undefined,actions:storyActions(row)})))),
    h(PromptStage,{title:(globalThis.__dshTavernT?.("stageAssetPackCardUi.c155f01d") ?? "导演模型"),tokens:ctx.active.stage?directorTokens:null,help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.0ae27688") ?? "正文写完后发给导演的全部内容，导演按它安排背景、人物、BGM 和演出。")},body),
    judge&&h(PromptStage,{title:(globalThis.__dshTavernT?.("assetCatalogue.40d96917") ?? "判断模型"),tokens:judgeTokens,help:(globalThis.__dshTavernT?.("stageAssetPackCardUi.fe9e87bf") ?? "导演之前，这些请求体原样发给判断模型，问哪些未命中的绿灯素材适合本轮。"),
        action:ctx.onJudge&&promptIcon('edit',(globalThis.__dshTavernT?.("stageAssetPackCardUi.20c0f957") ?? "编辑判断模型"),()=>ctx.onJudge())},
      judgeRows.length?h('ul',{className:'ap-prompt-rows','aria-label':(globalThis.__dshTavernT?.("stageAssetPackCardUi.94a071ea") ?? "判断模型请求")},judgeRows.map(row=>h(PromptRow,{key:row.id,row,note:row.note,
        extra:row.pieces.length&&row.pieces[0].key!=='judge-body'?rawToggle(row):null,body:h(JudgePromptBody,{row,rows:judgeRows,raw:rawOf(row)})}))):
      h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("stageAssetPackCardUi.025fb2c2") ?? "本轮没有要判断的素材")})),
    error&&h('p',{className:'ap-alert',role:'alert'},error));
}

// Pack preview strip: faces, interleaved pictures, and kind icons cached by revision and blob content hash.
const PV_MAX=8,PV_FACES_WITH_PICTURES=5,PV_PREFIX='dsh-tavern:pack-tiny:v1:',PV_INDEX='dsh-tavern:pack-tiny-index:v2',PV_INDEX_V1='dsh-tavern:pack-tiny-index:v1',PV_STORE_MAX=480,PV_STORE_CHARS=900000;
const PV_SIZES={face:[48,48],wide:[66,44],item:[48,48]},PV_PICTURE_KINDS=['backgrounds','cg','props'];
const PV_AUDIO=['music','sfx','ambience'],PV_OTHER=['skins','looks','performances','directions','widgets'];
const pvLists=new Map();
function pvFace(figure,sprites){
  const outfits=figure?.outfits||[],outfit=outfits.find(o=>o.enabled)||outfits[0];if(!outfit)return null;
  const view={...figure,enabled:true,outfits:outfits.map(o=>o===outfit?{...o,enabled:true}:o)};
  const avatar=selectFigureAvatar(view,sprites||{},{outfitKey:outfit.key,emotion:'calm'});
  return avatar?.hash&&avatar.stateId==='calm'&&avatar.outfitKey===outfit.key?{hash:avatar.hash,crop:avatar.crop||null,shape:'face'}:null;
}
const pvPictureHash=asset=>asset.variants?asset.variants.entries.find(row=>row.id===asset.variants.default)?.content.media:asset.media;
const pvPictureTile=(kind,id,hash)=>({key:kind+':'+id,hash,crop:null,shape:kind==='props'?'item':'wide'});
function pvIconsAndNames(has,hasFigures,hasVoices){
  const icons=[...PV_AUDIO.filter(has),...(hasVoices?['voice']:[]),...PV_OTHER.filter(has)];
  const names=[...(hasFigures?['figures']:[]),...PV_PICTURE_KINDS.filter(has),...icons].map(k=>k==='voice'?(globalThis.__dshTavernT?.("common.0f10bb37") ?? "配音"):kinds[k]);
  return {icons,names};
}
function buildPackPreview(pack){
  const manifest=pack.manifest||{},assets=manifest.assets||[],has=kind=>assets.some(a=>a.kind===kind);
  const faces=(manifest.figures||[]).map(id=>{const figure=pack.figures?.[id],face=figure&&pvFace(figure,pack.sprites);return face&&{key:'f:'+id,...face};}).filter(Boolean);
  const pools=PV_PICTURE_KINDS.map(kind=>assets.filter(a=>a.kind===kind&&pvPictureHash(a)).sort((a,b)=>(b.enabled!==false)-(a.enabled!==false))
    .map(a=>pvPictureTile(kind,a.id,pvPictureHash(a))));
  const pictures=[];for(let i=0;pictures.length<PV_MAX&&pools.some(p=>i<p.length);i++)for(const p of pools)if(i<p.length&&pictures.length<PV_MAX)pictures.push(p[i]);
  const shownFaces=faces.slice(0,pictures.length?PV_FACES_WITH_PICTURES:PV_MAX),shownPictures=pictures.slice(0,PV_MAX-shownFaces.length);
  return {faces:shownFaces,pictures:shownPictures,...pvIconsAndNames(has,!!(manifest.figures||[]).length,Object.keys(manifest.voiceLibrary?.voices||{}).length>0)};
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
const pvMemory=new Map(),pvFailed=new Set(),pvPending=new Set(),pvListeners=new Map(),pvQueue=[];
let pvActive=0,pvIndexCache=null;
const pvKey=item=>item.hash+'|'+item.shape+(item.crop?'|'+[item.crop.x,item.crop.y,item.crop.w,item.crop.h].map(n=>Math.round(n*1e4)).join(','):'');
function pvStore(){try{return typeof localStorage==='undefined'?null:localStorage;}catch(_){return null;}}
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
}
function pvListen(key,fn){let set=pvListeners.get(key);if(!set){set=new Set();pvListeners.set(key,set);}set.add(fn);return()=>{set.delete(fn);if(!set.size&&pvListeners.get(key)===set)pvListeners.delete(key);};}
function pvNotify(key){for(const fn of [...(pvListeners.get(key)||[])])fn();}
const pvCan=()=>typeof createImageBitmap==='function'&&typeof OffscreenCanvas==='function'&&typeof fetch==='function'&&typeof FileReader==='function';
const pvIdle=()=>new Promise(resolve=>typeof requestIdleCallback==='function'?requestIdleCallback(()=>resolve(),{timeout:500}):setTimeout(resolve,16));
function pvRequest(binding,packId,item){
  const key=pvKey(item);
  if(pvMemory.has(key)||pvFailed.has(key)||pvPending.has(key))return;
  if(!pvCan()||!binding?.previewMedia){pvFailed.add(key);pvNotify(key);return;}
  pvPending.add(key);pvQueue.push({binding,packId,item,key});pvPump();
}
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
function summaryPreview(row){
  const counts=row.counts||{},has=kind=>counts[kind]>0;
  const pictures=(row.pictures||[]).slice(0,PV_MAX).map(p=>pvPictureTile(p.kind,p.id,p.hash));
  return {faces:[],pictures,...pvIconsAndNames(has,has('figures'),row.voices>0)};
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
