  // In-app asset generation. A picture is made where it goes: a 差分 tile (编辑's grid, 生图's wall) opens the
  // ONE generation dialog (GenDialog), and the request then runs in the tile itself (a ring and the time, 排队, 待采用, ⚠).
  // The batch buttons send one request per missing 差分 with its default prompt and no dialog. Generation draws from the
  // 设定图 or the 设定文字 (外貌 + 服装描述), never from 平和 (平和 only stays the ruler an adopted 立绘 is aligned to). Nothing loops,
  // retries or refills in the background, and nothing here talks about money. The pack modal owns one controller
  // (useAssetGen); nothing is read from the backend until a 生图 surface opens.
  const GEN_POLL_MS=1500,GEN_REF_LIMIT=4,GEN_REF_BYTES=8*1024*1024;
  // ⚠ chips: a short label per deterministic check; the backend sentence is the tooltip.
  const GEN_WARNINGS={NO_TRANSPARENCY:(globalThis.__dshTavernT?.("stageAssetPackGenUi.9c60f66c") ?? "没有透明背景"),EDGE_CONTACT:(globalThis.__dshTavernT?.("stageAssetPackGenUi.5f8e3275") ?? "人物碰到边缘"),CELL_EDGE_CONTACT:(globalThis.__dshTavernT?.("stageAssetPackGenUi.31e254a2") ?? "碰到格子边缘"),ASPECT_MISMATCH:(globalThis.__dshTavernT?.("stageAssetPackGenUi.1f2c4879") ?? "比例不对"),LOW_RESOLUTION:(globalThis.__dshTavernT?.("stageAssetPackGenUi.02e3c728") ?? "分辨率偏低"),
    EMPTY_IMAGE:(globalThis.__dshTavernT?.("stageAssetPackGenUi.fece364c") ?? "图是空的"),CHECK_UNAVAILABLE:(globalThis.__dshTavernT?.("stageAssetPackGenUi.469a8520") ?? "无法自动检查"),SHEET_UNSLICEABLE:(globalThis.__dshTavernT?.("stageAssetPackGenUi.11b17933") ?? "不能自动切分")};
  // The host has no API that opens a settings section, so the way there is written out once.
  // Pictures come from the 配图 plugin's channel; the server's message names what to change there.
  const GEN_PROBLEMS={UNSUPPORTED_CHANNEL:(globalThis.__dshTavernT?.("stageAssetPackGenUi.aedc7f8f") ?? "当前生图渠道不能生成这张素材 · 设置 → 配图"),NOT_CONFIGURED:(globalThis.__dshTavernT?.("stageAssetPackGenUi.7b2498a3") ?? "还没配置生图渠道 · 设置 → 配图")};
  // An earlier request of the same slot never answered: the next one asks first (the backend's confirmNewRequestIds gate).
  const GEN_UNCERTAIN=(globalThis.__dshTavernT?.("stageAssetPackGenUi.b8000856") ?? "上一次请求没有返回结果，不会自动重试。仍要再生成一张吗？");
  const GEN_POSE_ROLE='User pose reference: borrow only the pose and expression idea, never the face or outfit';
  const GEN_ART_ROLE='User artwork of this character: authority for identity, outfit and style';
  const GEN_CURRENT_ROLE='Current picture of this slot: may keep its composition and pose; the settei stays the authority for identity and outfit';
  const GEN_BASE_ROLE='Base image to edit: keep identity, outfit, pose, framing and background exactly; change only what the user notes ask for';
  const GEN_REASONS={layered:(globalThis.__dshTavernT?.("stageAssetPackGenUi.4db8d0d9") ?? "这个差分是动态立绘：在它格子的菜单里选「重画…」"),
    sheet:(globalThis.__dshTavernT?.("stageAssetPackGenUi.7778c907") ?? "先有首个差分立绘或设定图，才能一次生成八个头像"),avatars:(globalThis.__dshTavernT?.("stageAssetPackGenUi.f8ae3ff9") ?? "缺头像的差分还没有立绘：先有立绘，才能生成头像"),basis:(globalThis.__dshTavernT?.("stageAssetPackGenUi.24c18314") ?? "还没有设定：先写外貌或服装描述，或准备一张设定图"),edit:(globalThis.__dshTavernT?.("stageAssetPackGenUi.b2b28ea0") ?? "先写想改哪里"),busy:(globalThis.__dshTavernT?.("stageAssetPackGenUi.5c4f7a97") ?? "这一格正在生成")};
  // the eight base faces of the eight-face sheet, in its layout order (key,
  // shared name). The sheet is used only when every one of them is a declared 差分 still missing its 头像.
  const GEN_SHEET_FACES=[['joy',(globalThis.__dshTavernT?.("assetPackImportUi.72c38981") ?? "喜悦")],['anger',(globalThis.__dshTavernT?.("assetPackImportUi.afa04bf5") ?? "愤怒")],['sad',(globalThis.__dshTavernT?.("assetPackImportUi.a0c45ee3") ?? "悲伤")],['anxious',(globalThis.__dshTavernT?.("assetPackImportUi.168469b0") ?? "紧张")],['calm',(globalThis.__dshTavernT?.("assetPackImportUi.687ade63") ?? "平和")],['shy',(globalThis.__dshTavernT?.("assetPackImportUi.03637e9c") ?? "害羞")],['disgust',(globalThis.__dshTavernT?.("assetPackImportUi.343092e4") ?? "嫌弃")],['love',(globalThis.__dshTavernT?.("assetPackImportUi.1639c95d") ?? "爱恋")]];
  // The shared confirmation gate (image-billing-confirmation.js, also scene illustration's) words its refusal for that page;
  // here it only means the earlier request needs confirming first (no money talk in 生图).
  const genError=e=>e?.code==='BILLING_CONFIRMATION_REQUIRED'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.3728663d") ?? "上一次请求没有返回结果，请确认后再生成"):errorText(e);
  const genKey=t=>t.kind==='background'?'background/'+(t.assetId||''):[t.kind,t.figureId,t.outfitKey,t.emotionId||''].join('/');
  const genShown=job=>['running','candidate','save_failed','failed'].includes(job?.status);
  const avatarDeadline='采用后请在关闭本窗口前下载原图';
  const genSleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  function genBytes(base64){const s=atob(base64),out=new Uint8Array(s.length);for(let i=0;i<s.length;i++)out[i]=s.charCodeAt(i);return out;}
  function genBase64(bytes){let s='';for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));return btoa(s);}
  // The slot a generation writes, by the backend's own rule: the emotion's own sprite state (平和 → default), its own avatar.
  function genOwnSprite(outfit,manifest,id){
    // read through the sprite's view (hybrid / flat / layered alike), as the backend does.
    const state=outfit?.sprite&&manifest?emotionState(outfit,manifest,id):null,src=state?.stage?.src||state?.src;
    return src?outfit.sprite.assets?.[src]||null:null;
  }
  const genDefaultId=(figure,outfit)=>outfit?.defaultEmotion??figure?.emotions?.[0]?.id;
  const genSaid=v=>!!String(v||'').trim();
  // What a generation draws from: a picture (the outfit 设定图 or the figure's identity board), else the 设定文字 (外貌 /
  // 服装描述), else nothing yet — then 生成 waits for one (the tile menu offers the ways to make it).
  function genBasis(figure,outfit,look){return outfit?.settei||figure?.identitySettei?'image':genSaid(look?.face)||genSaid(outfit&&look?.upper(outfit.key))?'text':'';}
  // The prompt a 差分 starts from: its name and 使用情景; a cell's 「存为默认」 (outfit.genPrompts, owner U4) replaces it for
  // that figure × outfit × 差分 only. The shared fixed layer is the template file (presets/asset-gen/templates).
  const genBuiltPrompt=row=>row?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.a68f2d44", { p0: row.label, p1: genSaid(row.guidance)?'，'+row.guidance.trim():'' }) : (row.label+'的表情'+(genSaid(row.guidance)?'，'+row.guidance.trim():'')+'。')):'';
  const genPromptFor=(outfit,kind,row)=>outfit?.genPrompts?.[kind]?.[row?.id]||genBuiltPrompt(row);
  // The latest group of a target left an unconfirmed request: the next one goes through the gate.
  function genUncertain(list,target){
    const key=genKey(target),mine=(list||[]).filter(j=>genKey(j.target)===key);if(!mine.length)return false;
    const last=mine.reduce((a,b)=>b.createdAt>a.createdAt?b:a);
    return mine.some(j=>j.groupId===last.groupId&&j.outcome==='unconfirmed'&&j.status!=='running');
  }
  // ---------- The controller (one per pack modal) ----------
  // Every pack write still goes through the modal's serialized writer (`enqueue`); sprite / avatar candidates are adopted
  // through the original importFigureImage (receipts kept per job, so a retry never imports a slot twice).
  function useAssetGen({binding,packId,enqueue,importFigureImage,onPacksChanged,savePictureFile}) {
    const [jobs,setJobs]=React.useState(null),[pending,setPending]=React.useState({}),[errors,setErrors]=React.useState({}),[adoptErrors,setAdoptErrors]=React.useState({}),[problem,setProblem]=React.useState('');
    const [sheet,setSheet]=React.useState(null),[dialog,setDialog]=React.useState(null),[gate,setGate]=React.useState(null),[models,setModels]=React.useState({}),[run,setRun]=React.useState(null);
    const alive=React.useRef(true),active=React.useRef(false),known=React.useRef(null),queue=React.useRef([]),pumping=React.useRef(false),receipts=React.useRef(new Map()),urls=React.useRef(new Map()),sheets=React.useRef(0),epoch=React.useRef(0);
    const dropping=React.useRef(new Set()),progressRef=React.useRef(null);
    const [originals,setOriginals]=React.useState({}),[adopting,setAdopting]=React.useState({}),[sliceSizes,setSliceSizes]=React.useState({});
    React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;queue.current=[];};},[]);
    const call=async(method,args)=>(await binding.rpc(method,args))?.data;
    const settle=()=>enqueue(async c=>({value:c})).then(r=>r.value);
    const show=list=>{known.current=list;if(alive.current)setJobs(list);};
    const merge=list=>{epoch.current++;const map=new Map((known.current||[]).map(j=>[j.jobId,j]));for(const j of list||[])if(j)map.set(j.jobId,j);show([...map.values()]);};
    const mark=(key,value)=>setPending(p=>{const next={...p};if(value)next[key]=value;else delete next[key];return next;});
    const fail=(key,message)=>setErrors(e=>{const next={...e};if(message)next[key]=message;else delete next[key];return next;});
    // Why the waiting picture of a slot was not adopted (the tile's ⚠). Kept apart from a failed start, so the 重画 dialog
    // never shows an adoption's reason as if its own request had failed; a new request or an adoption clears it.
    const adoptFail=(key,message)=>setAdoptErrors(e=>{const next={...e};if(message)next[key]=message;else delete next[key];return next;});
    // A list that left before a newer write came back is stale: it is read again instead of overwriting the write.
    async function refresh(){
      for(let attempt=0;attempt<3;attempt++){
        const seen=epoch.current;
        try{const list=await call('listAssetCandidates',{packId});if(seen!==epoch.current)continue;show(list||[]);}catch(_){if(!known.current)show([]);}
        break;
      }
      return known.current||[];
    }
    const open=()=>{if(active.current)return;active.current=true;refresh();};
    // Polling only while a request of this pack is in flight.
    React.useEffect(()=>{if(!jobs?.some(j=>j.status==='running'))return;const t=setTimeout(refresh,GEN_POLL_MS);return()=>clearTimeout(t);},[jobs]);
    React.useEffect(()=>{
      if(typeof window==='undefined')return;
      const focus=()=>{if(active.current)refresh();};
      window.addEventListener('focus',focus);
      return()=>window.removeEventListener('focus',focus);
    },[]);
    // One picture waits per slot: when a newer candidate arrives (a 重画 / 改图 of a waiting one), the older one is dropped;
    // until then the older one stays, and it is on show again when the newer request brings nothing.
    React.useEffect(()=>{
      if(!jobs)return;const newest=new Map();
      for(const j of jobs)if(['candidate','save_failed'].includes(j.status)&&j.target.kind!=='background'){const k=genKey(j.target),b=newest.get(k);if(!b||j.createdAt>b.createdAt)newest.set(k,j);}
      for(const j of jobs)if(j.status==='candidate'&&j.target.kind!=='background'&&newest.get(genKey(j.target))!==j&&!dropping.current.has(j.jobId)){dropping.current.add(j.jobId);reject(j).catch(()=>{});}
    },[jobs]);
    const jobFor=target=>{
      const key=genKey(target);let best=null,held=null;
      for(const j of jobs||[]){if(genKey(j.target)!==key)continue;if(!best||j.createdAt>=best.createdAt)best=j;if(['candidate','save_failed'].includes(j.status)&&(!held||j.createdAt>=held.createdAt))held=j;}
      if(held&&best!==held&&!['running','accepted'].includes(best.status))return held;
      return genShown(best)?best:null;
    };
    const ask=count=>new Promise(resolve=>setGate({count,resolve}));
    // prepare → (gate) → generate. The backend retires the original only after a new candidate is saved.
    async function start(target,input={},{approved=false,plan:kept}={}){
      const key=genKey(target);open();mark(key,'starting');fail(key,'');adoptFail(key,'');
      try{
        let plan=kept;
        if(!plan){
          const pack=await settle();
          try{plan=await call('prepareAssetGeneration',{target,expectedRevision:pack.revision,...input});}
          catch(e){if(GEN_PROBLEMS[e.code])setProblem(e.message||GEN_PROBLEMS[e.code]);throw e;}
          if(alive.current)setProblem('');
          const confirm=plan.confirmNewRequestIds||[];
          if(confirm.length&&!approved&&!await ask(confirm.length))return null;
        }
        const confirm=plan.confirmNewRequestIds||[];
        let result;
        try{result=await call('generateAssetCandidate',{planId:plan.planId,consentToken:plan.consentToken,...(confirm.length?{confirmNewRequestIds:confirm}:{})});}
        catch(e){throw Object.assign(e,{plan});}
        if(alive.current)setModels(m=>({...m,...Object.fromEntries(result.jobs.map(j=>[j.jobId,plan.provider?.model||'']))}));
        merge(result.jobs);
        return result.jobs[0];
      }catch(e){fail(key,GEN_PROBLEMS[e.code]?'':genError(e)||(globalThis.__dshTavernT?.("pluginExtensions.64ba75d9") ?? "生成失败"));throw e;}
      finally{mark(key,'');}
    }
    const openSheet=(target,input,extra)=>{open();setSheet({id:++sheets.current,target,input,...extra});};
    // The 生成背景 / eight-face sheet requests: started at once, their sheet opens on the progress.
    function startSlot(target,input){openSheet(target,input);return start(target,input).catch(()=>null);}
    // 「生成缺失立绘」 / 「生成缺失头像」 (owner U2): one request per item ({target, input}), at most four in flight; the
    // ones not yet sent are dropped by 停止 or when the modal closes. `run` is the batch the heading counts (「生成中 a/b」).
    async function batch(items){
      if(!items.length)return;
      open();const list=await refresh(),uncertain=new Set(items.filter(i=>genUncertain(list,i.target)).map(i=>genKey(i.target)));
      if(uncertain.size&&!await ask(uncertain.size))return;
      const keys=items.map(i=>genKey(i.target)),live=progressRef.current;
      setRun(r=>({keys:[...new Set([...(live&&r?r.keys:[]),...keys])]}));
      for(const item of items){queue.current.push({target:item.target,input:item.input||{},approved:uncertain.has(genKey(item.target))});mark(genKey(item.target),'queued');}
      pump();
    }
    async function pump(){
      if(pumping.current)return;pumping.current=true;
      try{
        while(alive.current&&queue.current.length){
          const item=queue.current.shift();
          try{await start(item.target,item.input,{approved:item.approved,plan:item.plan});}
          catch(e){
            // The same target is already drawing: the same consented plan is sent once it is done.
            if(e.code==='BUSY'&&e.plan&&alive.current){queue.current.push({...item,plan:e.plan});mark(genKey(item.target),'queued');fail(genKey(item.target),'');await genSleep(GEN_POLL_MS*2);await refresh();}
            else if(GEN_PROBLEMS[e.code])for(const rest of queue.current.splice(0))mark(genKey(rest.target),'');
          }
        }
      }finally{pumping.current=false;}
    }
    function dequeue(target){const key=genKey(target);queue.current=queue.current.filter(item=>genKey(item.target)!==key);mark(key,'');}
    // 停止: the batch's requests not yet sent are dropped and the ones in flight cancelled; what came back stays.
    async function stop(){
      const keys=new Set(run?.keys||[]);
      queue.current=queue.current.filter(item=>{const key=genKey(item.target);if(!keys.has(key))return true;mark(key,'');return false;});
      for(const j of known.current||[])if(j.status==='running'&&keys.has(genKey(j.target)))await cancel(j).catch(()=>{});
    }
    const forget=jobId=>{for(const key of [...urls.current.keys()])if(key.startsWith(jobId+'|'))urls.current.delete(key);receipts.current.delete(jobId);};
    async function cancel(job){merge([await call('cancelAssetGenerationJob',{jobId:job.jobId})]);}
    async function reject(job){const done=await call('rejectAssetCandidate',{jobId:job.jobId});forget(job.jobId);merge([done]);return done;}
    async function retrySave(job){merge([await call('retryAssetCandidateSave',{jobId:job.jobId})]);}
    // The background sheet's 「按意见重画」 (a note on the frozen request).
    function redraw(job,note){
      const room=(job.references||[]).filter(ref=>!ref.redraw).length<GEN_REF_LIMIT;
      return start(job.target,{redrawOf:job.jobId,note,useCandidateReference:room});
    }
    // Candidate pixels for previews: one read per job / slice, kept as a data URL while the modal is open.
    function candidateUrl(jobId,emotionId){
      const key=jobId+'|'+(emotionId||'');let entry=urls.current.get(key);
      if(!entry){
        entry=call('readAssetCandidate',{jobId,...(emotionId?{emotionId}:{})}).then(d=>{
          // Measure the previewed slice, including sheets saved before avatar fitting existed.
          if(emotionId)setSliceSizes(s=>({...s,[key]:d.size}));
          return 'data:'+d.mediaType+';base64,'+d.base64;
        });
        urls.current.set(key,entry);entry.catch(()=>urls.current.delete(key));
      }
      return entry;
    }
    const candidateData=(job,emotionId)=>call('readAssetCandidate',{jobId:job.jobId,...(emotionId?{emotionId}:{})});
    // 下载: a waiting picture as it arrived, whether or not it can be adopted.
    async function download(job,name,emotionId){savePictureFile(await candidateFile(job,emotionId),name+'.png');}
    // Only the current window holds the original File after finalize removes the candidate on disk.
    function avatarNotices(figure,outfit){
      if(!outfit)return null;
      const rows=[],size=n=>(n/1024**2).toFixed(2)+' MiB';
      for(const {id,label} of figure.emotions||[]){
        const target={packId,figureId:figure.id,outfitKey:outfit.key,emotionId:id,kind:'avatar'},key=genKey(target);
        const cell=genCell({jobFor,pending,errors,adoptErrors},target),job=cell.job;
        const bytes=cell.sheet?sliceSizes[job?.jobId+'|'+id]:job?.candidate?.size,limit=job?.candidate?.avatarByteLimit;
        const waiting=cell.state==='candidate'&&(bytes>limit||!cell.sheet&&!!cell.error),done=originals[key];
        if(!waiting&&(!done||outfit.avatars?.[done.imageId||outfitImageId(outfit,id)]!==done.hash))continue;
        const name=(label||'')+'头像',fileName=figure.name+'-'+outfit.label+'-'+name,busy=adopting[job?.jobId];
        let text;
        if(waiting&&bytes<=limit)text=cell.error;
        else if(waiting){
          const before=size(bytes)===size(limit)?bytes+' 字节':size(bytes);
          text=before+'，将尝试优化至 '+limit/1024**2+' MiB 以内。'+avatarDeadline;
        }else{
          const {originalWidth,originalHeight,width,height}=done.fit;
          const dimensions=(originalWidth===width&&originalHeight===height?'':originalWidth+'×'+originalHeight+' → ')+width+'×'+height;
          text=size(done.file.size)+' → '+size(done.fit.size)+' · '+dimensions+' WebP（仅本窗口可取原图）';
        }
        const save=()=>waiting?download(job,fileName,cell.sheet?id:null).catch(e=>adoptFail(key,errorText(e))):savePictureFile(done.file,fileName+'.png');
        const error=waiting&&!busy&&cell.error;
        rows.push(h('div',{key,className:'ap-notice',role:error?'alert':'status'},
          h('span',{className:error?'ap-gen-warn-ink':undefined},error&&h(Glyph,{name:'warning'}),name+' · '+(error||text)),
          h(Button,{disabled:!!busy,onClick:save},'下载原图'),busy&&h(Spinner)));
      }
      return rows.length?h('div',{className:'ap-gen-notices'},rows):null;
    }
    // The 画风 menu of this pack (asset-pack-style-ui.js) and, for an asset kind, the style it paints in now and from where.
    const listStyles=kind=>call('listAssetGenStyles',{packId,kind});
    async function candidateFile(job,emotionId,forImport=false){
      const d=await call('readAssetCandidate',{jobId:job.jobId,...(emotionId?{emotionId}:{}),...(forImport?{forImport:true}:{})});
      return new File([genBytes(d.base64)],(emotionId||job.target.kind)+'.png',{type:d.mediaType});
    }
    const finalize=(job,extra,revision)=>enqueue(async c=>{merge([await call('acceptAssetCandidate',{jobId:job.jobId,expectedRevision:revision??c.revision,...extra})]);return {snapshot:await binding.service.getPackSnapshot({packId})};});
    // 采用. settei / background: the backend writes the original pack (CAS on its slot). sprite / avatar: the candidate goes
    // through importFigureImage (aligned sprite read), then accept with the receipt. A sheet imports slot by slot and
    // resumes after a failure from the first slot without a receipt. Older candidates of the same slot are dropped.
    async function accept(job,options){
      if(!job.candidate?.avatarByteLimit)return adopt(job,options);
      if(job.target.kind==='avatar')adoptFail(genKey(job.target),'');
      setAdopting(a=>({...a,[job.jobId]:true}));
      try{return await adopt(job,options);}
      finally{setAdopting(a=>{const next={...a};delete next[job.jobId];return next;});}
    }
    async function adopt(job,{replace=false,keywords}={}){
      const t=job.target;
      if(['settei','identity-settei','background'].includes(t.kind)){
        await enqueue(async c=>{merge([await call('acceptAssetCandidate',{jobId:job.jobId,expectedRevision:c.revision,keywords,...(replace?{replace:true}:{})})]);return {snapshot:await binding.service.getPackSnapshot({packId})};});
      } else {
        const receipt=receipts.current.get(job.jobId)||{hashes:{},originals:{}};receipts.current.set(job.jobId,receipt);
        const sheet=t.kind==='avatar-sheet',slots=sheet?t.emotionIds.filter(Boolean):[t.emotionId],avatarLimit=job.candidate?.avatarByteLimit;
        // Chain the avatar writes to the snapshot the user accepted, including the final receipt.
        let revision=avatarLimit?(await settle()).revision:undefined;
        // Preflight every pending cell before the first write. The server sees the unpadded grid.
        const pending=new Map();
        for(const id of slots){
          if(receipt.hashes[id])continue;
          if(t.kind==='avatar'){
            const {checks,size,width,height}=job.candidate;
            const limit=size>avatarLimit?'原图 '+size+' 字节，头像上限 '+avatarLimit/1024**2+' MiB。':'';
            if(checks?.warnings?.some(w=>w.code==='CHECK_UNAVAILABLE'))throw new Error(limit+'无法检查透明底，请检查 PNG 编码和尺寸（上限 8192 像素、总计 32 MP）');
            if(checks?.hasTransparency===false&&checks.visiblePixels===width*height)throw new Error(limit+'头像没有透明底，不能采用。请重画或下载原图处理后单独导入');
          }
          pending.set(id,await candidateFile(job,sheet?id:null,true));
        }
        for(const [id,image] of pending){
          await importFigureImage(t.figureId,t.outfitKey,id,image,t.kind==='sprite'?'sprite':'avatar',{expectedPackId:packId,expectedRevision:revision??(await settle()).revision,imageId:t.imageId,avatarLimit,onImported:r=>{
            receipt.hashes[id]=r.hash;if(avatarLimit)revision=r.revision;
            if(r.fit)receipt.originals[genKey({...t,kind:'avatar',emotionId:id})]={...r,file:image,imageId:t.imageId};
          }});
        }
        await finalize(job,sheet?{importedHashes:receipt.hashes}:{importedHash:receipt.hashes[t.emotionId]},revision);
        if(Object.keys(receipt.originals).length)setOriginals(all=>({...all,...receipt.originals}));
      }
      // Adopting settles the slot: other candidates of it are dropped, and a failed request's ⚠ (a redraw that brought
      // nothing) is cleared with it.
      forget(job.jobId);fail(genKey(t),'');adoptFail(genKey(t),'');
      for(const j of known.current||[])if(j.jobId!==job.jobId&&['candidate','failed'].includes(j.status)&&genKey(j.target)===genKey(t)&&!dropping.current.has(j.jobId)){dropping.current.add(j.jobId);reject(j).catch(()=>{});}
      onPacksChanged?.();
      follow((known.current||[]).find(j=>j.jobId===job.jobId)||job);
    }
    // gen-ui b5: what waited for this picture's 采用 (the job's followUp) is sent now, as a batch — a 立绘 carrying its own 头像
    // as the next follow-up; a 头像 goes straight (its 立绘 is there now).
    function follow(job){
      const t=job.target,list=job.followUp||[];if(!list.length)return;
      const at=(kind,emotionId)=>({packId:t.packId,figureId:t.figureId,outfitKey:t.outfitKey,kind,emotionId,...(kind==='avatar'&&job.acceptedImageId?{imageId:job.acceptedImageId}:{})}),opts=f=>({...(f.userPrompt?{userPrompt:f.userPrompt}:{}),...(f.style?{style:f.style}:{})});
      const sprites=list.filter(f=>f.kind==='sprite').map(f=>f.emotionId);
      batch(list.filter(f=>f.kind==='sprite'||!sprites.includes(f.emotionId)).map(f=>{const then=f.kind==='sprite'?list.filter(a=>a.kind==='avatar'&&a.emotionId===f.emotionId):[];
        return {target:at(f.kind,f.emotionId),input:{...opts(f),...(then.length?{followUp:then}:{})}};})).catch(()=>{});
    }
    // 「全部采用」: one after another (each its own CAS write); a slot that fails keeps its candidate and says why.
    async function acceptAll(list){
      let done=0;
      for(const job of list){try{await accept(job);done++;}catch(e){adoptFail(genKey(job.target),errorText(e));}}
      return done;
    }
    const dialogs=gate&&h(ConfirmDialog,{title:(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7887d4a") ?? "上一次还没有结果"),body:gate.count>1?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.b164ebb5", { p0: gate.count }) : ('其中 '+gate.count+' 项上一次请求没有返回结果，不会自动重试。仍要再生成吗？')):GEN_UNCERTAIN,confirmLabel:(globalThis.__dshTavernT?.("stageAssetPackGenUi.cc418b29") ?? "仍要生成"),
      onConfirm:()=>gate.resolve(true),onClose:()=>{gate.resolve(false);setGate(null);}});
    // the exact prompt and references a request would send, built by the backend without
    // a plan, a channel or a request.
    const previewPrompt=async(target,input={})=>{const pack=await settle();return call('prepareAssetGeneration',{target,expectedRevision:pack.revision,...input,preview:true});};
    // The batch the heading counts: done / total while any of it is queued, starting or drawing; else none.
    // Slots waiting for an earlier picture's 采用 (followUp of a request in flight or waiting): shown 「排队中」.
    const after=new Set((jobs||[]).filter(j=>['running','candidate','save_failed'].includes(j.status)).flatMap(j=>(j.followUp||[]).map(f=>genKey({...j.target,kind:f.kind,emotionId:f.emotionId}))));
    const progress=run?(()=>{const left=run.keys.filter(key=>{if(pending[key])return true;return (jobs||[]).some(j=>j.status==='running'&&genKey(j.target)===key);}).length;
      return left?{total:run.keys.length,done:run.keys.length-left,keys:run.keys}:null;})():null;
    progressRef.current=progress;
    return {jobs,pending,errors,adoptErrors,problem,models,sheet,dialog,progress,after,open,refresh,jobFor,start,startSlot,previewPrompt,batch,stop,dequeue,cancel,reject,retrySave,redraw,accept,acceptAll,
      candidateUrl,candidateData,listStyles,candidateFile,download,avatarNotices,adopting,dialogs,openSheet,clearError:key=>{fail(key,'');adoptFail(key,'');},
      openDialog:(target,extra={})=>{open();setDialog({id:++sheets.current,target,mode:'gen',...extra});},closeDialog:()=>setDialog(null),
      retarget:(target,extra)=>setSheet(s=>s&&{...s,...extra,target}),closeSheet:()=>setSheet(null),
      waiting:(figureId,kinds)=>(jobs||[]).some(j=>j.target.figureId===figureId&&(!kinds||kinds.includes(j.target.kind))&&['candidate','save_failed'].includes(j.status))};
  }
  // ---------- Pieces ----------
  function useCandidateUrl(gen,jobId,emotionId){
    const key=jobId?jobId+'|'+(emotionId||''):'',[value,setValue]=React.useState(null);
    React.useEffect(()=>{if(!jobId)return;let live=true;gen.candidateUrl(jobId,emotionId).then(url=>{if(live)setValue({key,url});},()=>{});return()=>{live=false;};},[key]);
    return value?.key===key?value.url:null;
  }
  function CandidateArt({gen,jobId,emotionId,className}) {
    const url=useCandidateUrl(gen,jobId,emotionId);
    return url?h(RevealImg,{src:url,alt:'',draggable:false,className}):h(Spinner,{key:jobId+(emotionId||''),fill:true});
  }
  // 查看大图 of a waiting candidate (its pixels are read once per job).
  function CandidateImageView({gen,jobId,label,actions,onClose}) {
    return h(PackImageView,{src:useCandidateUrl(gen,jobId),label,actions,onClose});
  }
  function GenWarnings({warnings}) {
    if(!warnings?.length)return null;
    return h('div',{className:'ap-gen-warns',role:'list','aria-label':(globalThis.__dshTavernT?.("stageAssetPackGenUi.eafce689") ?? "检查结果")},warnings.map((w,i)=>h('span',{key:w.code+i,role:'listitem',className:'ap-gen-warn',title:w.message},h(Glyph,{name:'warning'}),w.label||GEN_WARNINGS[w.code]||w.message)));
  }
  function useElapsed(since,on) {
    const [now,setNow]=React.useState(()=>Date.now());
    React.useEffect(()=>{if(!on)return;const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[on]);
    const s=Math.max(0,Math.floor((now-(since||now))/1000));
    return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
  }
  // ↑ ↓ (and ← → in a picture grid) walk a small 生图 menu.
  function genMenuKeys(e) {
    const items=[...e.currentTarget.querySelectorAll('button:not(:disabled),input')],i=items.indexOf(document.activeElement),n=items.length,next={ArrowDown:i+1,ArrowRight:i+1,ArrowUp:i-1,ArrowLeft:i-1,Home:0,End:n-1}[e.key];
    if(next===undefined||!n)return;e.preventDefault();items[(next+n)%n].focus();
  }
  // ---------- One slot as the grid sees it ----------
  // 'queued' / 'running' (with `since`) / 'candidate' / 'failed' / 'idle', and the job behind it. A 头像 counts the latest
  // eight-face sheet request covering it too (then `sheet` is that request's target).
  function genCell(gen,target){
    const key=genKey(target),own=gen.jobFor(target);
    const sheetTarget=target.kind==='avatar'?{packId:target.packId,figureId:target.figureId,outfitKey:target.outfitKey,kind:'avatar-sheet'}:null,cover=sheetTarget&&gen.jobFor(sheetTarget);
    const inSheet=!!cover&&(cover.target.emotionIds||[]).includes(target.emotionId),covering=inSheet&&(!own||cover.createdAt>own.createdAt)?cover:null,job=covering||own;
    const pend=gen.pending[key]||(inSheet&&!own?gen.pending[genKey(sheetTarget)]:'')||'';
    let state=pend==='queued'?'queued':pend||job?.status==='running'?'running':['candidate','save_failed'].includes(job?.status)?'candidate':job?.status==='failed'||(!job&&gen.errors[key])?'failed':'idle';
    const after=state==='idle'&&!!gen.after?.has(key);if(after)state='queued';
    const warnings=covering?covering.candidate?.slices?.[target.emotionId]?.checks?.warnings||[]:job?.candidate?.checks?.warnings||[];
    // A waiting candidate's `error` is why its last 采用 failed (「全部采用」 goes on past it; the tile keeps its ⚠).
    return {state,key,target,after,job:state==='idle'||state==='queued'?null:job,sheet:covering?covering.target:null,since:!pend&&job?.status==='running'?job.createdAt:null,
      error:state==='failed'?job?.error?.message||gen.errors[key]||'':state==='candidate'?gen.adoptErrors[key]||'':'',detail:state==='failed'?job?.error?.detail||'':'',warnings};
  }
  // The candidate in a 差分 tile: a 立绘 is cut to the head and shoulders (a generated 立绘 fills its 2:3 canvas centred,
  // the head in its top fifth), a 头像 shows whole.
  function GenFaceCandidate({gen,cell,kind}) {
    return h('span',{className:'ap-gen-face-art','data-kind':kind},h(CandidateArt,{gen,jobId:cell.job.jobId,emotionId:cell.sheet?cell.target.emotionId:null}));
  }
  // The marks a request leaves on a tile (编辑's roster and 生图's wall alike): a turning ring and the time (生成中),
  // 「排队中」, ⚠. A waiting candidate's decision is the ✕｜✓ pill beside the tile (GenTileDecide), not a mark.
  function GenFaceMarks({cell}) {
    const elapsed=useElapsed(cell.since,cell.state==='running'&&!!cell.since);
    if(cell.state==='queued')return h('span',{className:'ap-gen-queue'},(globalThis.__dshTavernT?.("backgroundWait.4dcbbcfa") ?? "排队中"));
    if(cell.state==='running')return h(React.Fragment,null,h(Spinner,{key:'run'+cell.key,fill:true,delay:0,className:'ap-gen-spin'}),cell.since?h('span',{className:'ap-gen-face-time'},elapsed):null);
    if(cell.state==='candidate')return genFlag(cell)||null;
    if(cell.state==='failed')return h('span',{className:'ap-gen-flag',title:genFailTitle(cell)},h(Glyph,{name:'warning'}));
    return null;
  }
  // status words are plain terms — 排队中 / 生成中 / 待采用 / 生图失败; a failure reads
  // 「没能生成：<reason>」 on the tile's hover, in the records and on the 新人物 page: the host's Chinese reason through the
  // shared playerErrorText (no provider English, no HTTP status —).
  const GEN_CELL_WORDS={queued:(globalThis.__dshTavernT?.("backgroundWait.4dcbbcfa") ?? "排队中"),running:(globalThis.__dshTavernT?.("common.57c08c73") ?? "生成中"),candidate:(globalThis.__dshTavernT?.("stageAssetPackGenUi.95c90533") ?? "待采用"),failed:(globalThis.__dshTavernT?.("stageAssetPackGenUi.aa174562") ?? "生图失败")};
  // A reason in channel words (English, an HTTP status) reads as the fallback; the hover then adds the channel's own words.
  const GEN_FAIL_FALLBACK=(globalThis.__dshTavernT?.("stageAssetPackGenUi.c0c8c8e1") ?? "生图渠道报错了，可在 设置 → 配图 检查这个渠道");
  const genFailText=reason=>{const why=String((typeof reason==='string'?reason:reason?.message)||'').replace(/^生图失败[：:]?/,'');
    return (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.9167917d", { p0: (why?playerErrorText(why,{fallback:GEN_FAIL_FALLBACK}):GEN_FAIL_FALLBACK).replace(/[。；;，,]$/,'') }) : ('没能生成：'+(why?playerErrorText(why,{fallback:GEN_FAIL_FALLBACK}):GEN_FAIL_FALLBACK).replace(/[。；;，,]$/,'')));};
  const genFailTitle=cell=>{const said=genFailText(cell.error),raw=cell.detail||String(cell.error||'');return said+(raw&&!said.includes(raw)?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.651d664a", { p0: raw }) : ('\n渠道原话：'+raw)):'');};
  // The preview card of the picked 差分 while its request runs (the ring, 生成中 / 排队中 and the time) and while a candidate
  // waits (the picture on the checkerboard, 「待采用」, the outfit 设定图 in a corner to compare against — mock E5 / E6).
  function GenStageWait({cell}) {
    const elapsed=useElapsed(cell.since,cell.state==='running'&&!!cell.since);
    return h('span',{className:'ap-gen-stage-wait',role:'status'},h(Spinner,{key:'wait'+cell.key,delay:0}),
      h('b',null,GEN_CELL_WORDS[cell.state==='queued'?'queued':'running']),cell.since&&cell.state==='running'&&h('small',null,elapsed));
  }
  function GenStageCandidate({gen,binding,packId,cell,kind,emotionId,settei}) {
    return h('span',{className:'ap-stand ap-gen-stand','data-kind':kind},
      h('span',{className:'ap-gen-stand-art'},h(CandidateArt,{gen,jobId:cell.job.jobId,emotionId:cell.sheet?emotionId:null})),
      h('span',{className:'ap-gen-badge is-stage'},(globalThis.__dshTavernT?.("stageAssetPackGenUi.95c90533") ?? "待采用")),
      settei&&h('span',{className:'ap-gen-pip',title:(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图")},h(Thumb,{binding,packId,hash:settei,label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图")}),h('small',null,(globalThis.__dshTavernT?.("common.add5c88f") ?? "设定图"))));
  }
  // The 差分 detail's request line (UI standard R9: the selected tile's actions under the grid): state, checks, actions.
  function GenCellStatus({gen,cell,outfit,onDialog}) {
    const [busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),elapsed=useElapsed(cell.since,cell.state==='running'&&!!cell.since);
    if(cell.state==='idle')return null;
    const run=fn=>{setBusy(true);setError('');return Promise.resolve().then(fn).catch(e=>setError(errorText(e))).finally(()=>setBusy(false));};
    const job=cell.job,basis=job?.references?.some(r=>r.hash&&r.hash===outfit?.settei)?(globalThis.__dshTavernT?.("stageAssetPackGenUi.7f2ce3ba") ?? "照服装设定图"):(globalThis.__dshTavernT?.("stageAssetPackGenUi.97ba728f") ?? "照设定文字");
    const actions=cell.state==='candidate'?(cell.sheet?[h(Button,{key:'view',disabled:busy,onClick:()=>gen.openSheet(cell.sheet)},(globalThis.__dshTavernT?.("assetPackFigureUi.ebd6c6e2") ?? "查看八个头像"))]:[
        h(Button,{key:'no',className:'ap-gen-no',disabled:busy,onClick:()=>run(()=>gen.reject(job))},(globalThis.__dshTavernT?.("assetPackFigureUi.adbe2468") ?? "不要")),
        h(Button,{key:'redraw',disabled:busy,onClick:()=>onDialog('redraw')},(globalThis.__dshTavernT?.("assetPackFigureUi.867d9168") ?? "重画…")),
        h(Button,{key:'yes',disabled:busy,onClick:()=>run(()=>gen.accept(job))},(globalThis.__dshTavernT?.("assetPackFigureUi.36545691") ?? "采用"))]):
      cell.state==='failed'?[h(Button,{key:'retry',disabled:busy,onClick:()=>run(()=>gen.start(cell.target,job?.userPrompt?{userPrompt:job.userPrompt}:{}))},h(Glyph,{name:'reset'}),(globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")),
        h(Button,{key:'adjust',disabled:busy,onClick:()=>onDialog('gen')},(globalThis.__dshTavernT?.("stageAssetPackGenUi.99cf86aa") ?? "调整后重试…"))]:
      [h(Button,{key:'stop',disabled:busy||cell.after||cell.state==='running'&&!job,title:cell.after?(globalThis.__dshTavernT?.("assetPackFigureUi.c73ca72e") ?? "采用前一张图后开始"):undefined,onClick:()=>run(()=>cell.state==='queued'?gen.dequeue(cell.target):gen.cancel(job))},cell.state==='queued'?(globalThis.__dshTavernT?.("assetPackFigureUi.e905f50a") ?? "取消排队"):(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))];
    // One row: the pill, the reason or detail, the actions; it wraps only when the width runs out. A
    // failure's reason is the host's text after the 「生图失败」 pill (no second ⚠).
    const meta=cell.state==='failed'?(cell.error?h('span',{className:'ap-gen-warn-ink'},cell.error):null):cell.error?h('span',{className:'ap-gen-warn-ink'},h(Glyph,{name:'warning'}),(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.8cc3a46c", { p0: cell.error }) : ('采用失败：'+cell.error))):
      cell.state==='candidate'&&!cell.sheet?h('span',null,basis+(job?.userPrompt?' · '+job.userPrompt:'')):cell.state==='running'&&cell.since?h('span',{className:'ap-gen-time'},elapsed):null;
    return h('div',{className:'ap-gen-status','data-state':cell.state,role:'group','aria-label':(globalThis.__dshTavernT?.("common.4aa23063") ?? "生成")},
      h('div',{className:'ap-gen-status-row'},h('span',{className:'ap-gen-pill','data-state':cell.state},GEN_CELL_WORDS[cell.state]),
        cell.state==='candidate'&&h(GenWarnings,{warnings:cell.warnings}),meta&&h('span',{className:'ap-gen-status-meta'},meta),h('span',{className:'ap-gen-status-actions'},actions)),
      error&&h('p',{className:'ap-field-error',role:'alert'},error));
  }
  // The ⚠ line a gated action leaves where it was clicked (for touch, where tooltips do not show). It stays until the next
  // action there (or the picked 差分 / view changes, which remounts its owner) — no timer, so it never vanishes unread.
  function useGenNote() {
    const [note,setNote]=React.useState('');
    return [note,text=>setNote(text||'')];
  }
  function GenGateNote({text,className=''}) {
    if(!text)return null;
    return h('p',{className:('ap-gen-gate '+className).trim(),role:'status'},h(Glyph,{name:'warning'}),h('span',null,text));
  }
  // ---------- The ONE generation dialog ----------
  // 编辑 and 生图 open the same dialog: 生成 / 重画 / 改图 a 差分 (输出 立绘＋头像 · 立绘 · 头像), a 服装 or 人物设定图, and
  // 添加服装 (a new outfit, optionally with its 服装设定图 and then its first 差分). One column — no preview, no divider lines:
  // 参考图 (the 设定图 that exist and, for 重画, the picture being redrawn; never a 平和 stand-in; a chip's ✕ leaves a
  // default out → `omit`; ＋ uploads), 外貌 / 服装描述 as read-only chips with ✎, 额外要求 (this 差分's default description;
  // changed → ↺ and 「存为默认」 for this cell only, U4), 画风 (the pack's default; changed → 「设为本包默认」). The footer's
  // quiet icon shows the full prompt (a preview: no plan, no request). Title 「生图」; the subtitle goes big → small:
  // figure · outfit · 差分 (· 重画 / 改图). A 头像 follows its 立绘: 「立绘＋头像」 sends the 立绘 now and its 头像 once that is
  // adopted (the job's followUp), as 添加服装 sends its first 差分 after the 服装设定图. Ctrl+Enter sends, Esc closes; the
  // request then runs in its tile and the dialog closes as soon as it is sent.
  const GEN_HELP={figure:(globalThis.__dshTavernT?.("stageAssetPackGenUi.597d2d30") ?? "这个人物的标准样貌图。之后的立绘、头像和服装设定图都以它为参考图。"),outfit:(globalThis.__dshTavernT?.("stageAssetPackGenUi.550636f7") ?? "这套服装的标准样貌图。这套服装之后的立绘和头像都以它为参考图。"),
    first:label=>(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.7d3cf383", { p0: label }) : ('两项都勾时先生成服装设定图；采用后再以它为参考图生成「'+label+'」的立绘和头像。')),style:(globalThis.__dshTavernT?.("stageAssetPackGenUi.c673fbb4") ?? "只用于这一次；「设为本包默认」后本包都用它，垃圾桶清除为无画风。"),
    look:(globalThis.__dshTavernT?.("stageAssetPackGenUi.944cb5ba") ?? "人照默认服装的设定图，衣服照这套的描述。"),base:(globalThis.__dshTavernT?.("stageAssetPackGenUi.18207b6f") ?? "默认服装：其他服装和场景配图都照这张认人。"),wearRef:(globalThis.__dshTavernT?.("stageAssetPackGenUi.5edca374") ?? "上传参考图：只在这次生成时参考")};
  const genWhere=(...parts)=>parts.filter(Boolean).join(' · ');
  const genFileInput=(ref,label,onFile)=>h('input',{ref,type:'file',hidden:true,tabIndex:-1,accept:'image/png,image/webp,image/jpeg','aria-label':label,onChange:e=>{const f=e.target.files?.[0];e.target.value='';if(f)onFile(f);}});
  // `bare`: no caption under the picture (the 新人物 page's 设定图 row names them in its label).
  function GenRefChip({binding,packId,hash,url,name,wide=false,bare=false,onRemove}) {
    const art=hash?h(Thumb,{binding,packId,hash,label:name,className:'ap-gen-ref-art'}):url?h('img',{src:url,alt:'',draggable:false}):h(Glyph,{name:'note'});
    return h('span',{className:'ap-gd-ref'},h('span',{className:'ap-gd-ref-chip'},h('span',{className:'ap-gen-ref is-static','data-wide':wide||undefined,role:'img','aria-label':name,title:name},art),
      onRemove&&h('button',{type:'button',className:'ap-gen-ref-x','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.d9016cb3", { p0: name }) : ('移除参考图 '+name)),title:(globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"),onClick:onRemove},h(Glyph,{name:'close'}))),!bare&&h('small',null,name));
  }
  // A user reference picture (uploaded or pasted) as the request sends it; refuses what the backend would.
  async function genReadUpload(file){
    if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error((globalThis.__dshTavernT?.("stageAssetPackGenUi.48d64bfb") ?? "参考图请选 PNG、JPEG 或 WebP"));
    if(file.size>GEN_REF_BYTES)throw new Error((globalThis.__dshTavernT?.("stageAssetPackGenUi.fb969da0") ?? "参考图最大 8 MB"));
    const base64=genBase64(new Uint8Array(await file.arrayBuffer()));
    return {id:file.name+file.size+Date.now()+Math.random().toString(36).slice(2,6),mediaType:file.type,base64,url:'data:'+file.type+';base64,'+base64};
  }
  // 外貌 / 服装描述 beside a 差分 request: a read-only chip 「name text ✎」; ✎ (or the text) turns it into the house inline
  // field in place — Enter / leaving saves the stored text (R17), Esc cancels — and back.
  function GenSaid({name,value,onSave}) {
    const [edit,setEdit]=React.useState(false),ref=React.useRef(null);
    React.useEffect(()=>{if(edit)ref.current?.focus?.();},[edit]);
    if(edit)return h('div',{className:'ap-gd-said is-edit',onBlur:e=>{if(!e.currentTarget.contains(e.relatedTarget))setTimeout(()=>setEdit(false),0);},onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();setEdit(false);}}},
      h(InlineField,{kind:'text',multiline:true,label:name,controlRef:ref,className:'ap-gd-said-field',value,placeholder:(globalThis.__dshTavernT?.("common.287a1d10") ?? "未填写"),maxLength:1000,onCommit:v=>{onSave(v);setEdit(false);}}));
    return h('span',{className:'ap-gd-said'},h('span',{className:'ap-gd-said-key'},name),
      h('button',{type:'button',className:'ap-gd-said-text','data-empty':!value||undefined,title:value||undefined,'aria-label':name+'：'+(value||(globalThis.__dshTavernT?.("common.287a1d10") ?? "未填写")),onClick:()=>setEdit(true)},value||(globalThis.__dshTavernT?.("common.287a1d10") ?? "未填写")),
      h(IconButton,{icon:'edit',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.99341213", { p0: name }) : ('编辑'+name)),className:'ap-icon-button ap-gd-said-edit',onClick:()=>setEdit(true)}));
  }
  const genCheck=(on,set,text)=>h('button',{type:'button',role:'checkbox','aria-checked':on,className:'ap-check-row ap-gd-check',onClick:()=>set(v=>!v)},
    h('span',{className:'ap-check-mark','aria-hidden':true},on&&h(Glyph,{name:'check'})),h('span',null,text));
  // The footer's quiet 「查看完整提示词」: the exact text a request would send, read on
  // demand before the popover opens so it places itself once with its real height.
  const GEN_STYLE_USES={figure:(globalThis.__dshTavernT?.("stageAssetPackGenUi.5086b01c") ?? "透明底人物"),sheet:(globalThis.__dshTavernT?.("common.add5c88f") ?? "设定图"),background:(globalThis.__dshTavernT?.("imagePromptStructureEditor.05bd7887") ?? "空背景"),scene:(globalThis.__dshTavernT?.("scriptCardUpdate.625b392c") ?? "场景")};
  function GenPeek({load,styleName}) {
    const [shown,setShown]=React.useState(null);
    return h(Popover,{label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.b3b1037d") ?? "完整提示词"),className:'ap-gd-peek',float:true,limit:520,
      trigger:({toggle,open})=>h(IconButton,{icon:'note',label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.81c87aec") ?? "查看完整提示词"),className:'ap-icon-button ap-gd-peek-btn','aria-haspopup':'dialog','aria-expanded':open,'aria-busy':shown?.busy||undefined,
        onClick:()=>{if(open){toggle();return;}setShown({busy:true});load().then(p=>{setShown({text:p.prompt,style:p.style});toggle();},e=>{setShown({error:errorText(e)});toggle();});}}),
      content:()=>h('div',{className:'ap-gd-peek-body'},!shown||shown.busy?h('p',{className:'ap-loading',role:'status'},h(Spinner),(globalThis.__dshTavernT?.("common.fcabadb2") ?? "正在读取…")):
        shown.error?h('p',{className:'ap-field-error',role:'alert'},h(Glyph,{name:'warning'}),shown.error):
        h(React.Fragment,null,shown.style&&shown.style.id!=='no-style'&&h('p',{className:'ap-gen-prompt-legend'},(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.5f9350b3", { p0: styleName(shown.style.id), p1: GEN_STYLE_USES[shown.style.use]||shown.style.use }) : ('配图插件会在末尾加上画风「'+styleName(shown.style.id)+'」用于'+(GEN_STYLE_USES[shown.style.use]||shown.style.use)+'的文字'))),
          h('pre',{className:'ap-gen-prompt-text ap-gd-peek-text',tabIndex:0,'aria-label':(globalThis.__dshTavernT?.("stageAssetPackGenUi.f113fb88") ?? "将发送的提示词")},shown.text)))});
  }
  function GenDialog({gen,binding,pack,commitFigure,importSettei,saveStyle}) {
    const d=gen.dialog,packId=pack.manifest.id,figure=pack.figures?.[d.target.figureId]||null,mode=d.mode||'gen',adding=mode==='outfit';
    const fig=!adding&&d.target.kind==='identity-settei',settei=fig||!adding&&d.target.kind==='settei',cellMode=!adding&&!settei,redo=mode==='redraw'||mode==='edit';
    const raw=fig?null:figure?.outfits.find(o=>o.key===d.target.outfitKey)||null,outfit=raw&&figureOutfitView(figure,raw);
    const rows=figure?figureEditorEmotions(figure):[],manifest=outfit?.sprite&&pack.sprites?.[outfit.sprite.manifestKey];
    const emotionId=cellMode?d.target.emotionId:null,row=rows.find(r=>r.id===emotionId)||null;
    const takes=cellMode&&!!outfit&&spriteSlotTakesStill(outfit,manifest,emotionId);
    const ownSprite=cellMode&&outfit?genOwnSprite(outfit,manifest,emotionId):null,ownAvatar=cellMode&&outfit?outfit.avatars?.[emotionId]||null:null;
    const outs=cellMode&&mode!=='edit'?[takes&&['both',(globalThis.__dshTavernT?.("stageAssetPackGenUi.a2749ab7") ?? "立绘＋头像")],takes&&['sprite',(globalThis.__dshTavernT?.("assetPackFigureUi.3ba83ed2") ?? "立绘")],['avatar',(globalThis.__dshTavernT?.("assetPackFigureUi.4ceeeb31") ?? "头像")]].filter(Boolean):[];
    const [out,setOut]=React.useState(()=>!cellMode||mode==='edit'?d.target.kind:outs.some(o=>o[0]===d.out)?d.out:d.target.kind==='avatar'||!takes?'avatar':mode==='redraw'?'sprite':'both');
    const kind=adding?'settei':settei?d.target.kind:out==='avatar'?'avatar':'sprite';
    const target=adding?null:fig?{packId,figureId:d.target.figureId,kind}:settei?{packId,figureId:d.target.figureId,outfitKey:d.target.outfitKey,kind}:{packId,figureId:d.target.figureId,outfitKey:d.target.outfitKey,kind,emotionId};
    const cell=target?genCell(gen,target):{state:'idle'};
    // 重画 / 改图 work on what the slot shows: the waiting candidate, else the adopted picture.
    const own=fig?figure?.identitySettei?.board||null:settei?outfit?.settei||null:kind==='avatar'?ownAvatar:ownSprite;
    const waiting=cell.state==='candidate'?cell.job:null,base=redo?(waiting?{job:waiting}:own?{hash:own}:null):null;
    const baseUrl=useCandidateUrl(gen,base?.job?.jobId||null,cell.sheet?emotionId:null);
    const defaultPrompt=cellMode&&mode!=='edit'&&outfit&&row?genPromptFor(outfit,kind,row):'';
    // Text fields commit on Enter / blur (a blur precedes 生成): the latest committed text is read from here.
    const texts=React.useRef(null);if(!texts.current)texts.current={prompt:mode==='redraw'&&waiting?.userPrompt||defaultPrompt,name:'',wear:''};
    const [prompt,setPromptState]=React.useState(texts.current.prompt),[saved,setSaved]=React.useState(false);
    const [removed,setRemoved]=React.useState([]),[uploads,setUploads]=React.useState([]),[style,setStyle]=React.useState(null),[styles,setStyles]=React.useState(null);
    const [busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
    const [name,setNameState]=React.useState(''),[wear,setWearState]=React.useState(''),[lamp,setLamp]=React.useState('keyword');
    const [words,setWords]=React.useState(()=>{const short=String(figure?.name||'').split(/[·・]/)[0].trim();return adding&&short?[short]:[];});
    const [sheetFile,setSheetFile]=React.useState(null),[genSheet,setGenSheet]=React.useState(true),[genFirst,setGenFirst]=React.useState(true);
    const [sheetUrl,setSheetUrl]=React.useState(null);
    React.useEffect(()=>{
      if(!sheetFile || typeof URL==='undefined' || !URL.createObjectURL)return;
      const url=URL.createObjectURL(sheetFile);
      setSheetUrl({file:sheetFile,url});
      return ()=>URL.revokeObjectURL(url);
    },[sheetFile]);
    const refInput=React.useRef(null),sheetInput=React.useRef(null),made=React.useRef(null),submitRef=React.useRef(null),look=useFigureLook(binding,packId,figure?.id);
    const setPrompt=v=>{texts.current.prompt=v;setPromptState(v);setSaved(false);};
    const setName=v=>{texts.current.name=v;setNameState(v);},setWear=v=>{texts.current.wear=v;setWearState(v);};
    // 画风: the pack's chain decides by default (the request then names none); a style picked here is sent for this request only.
    React.useEffect(()=>{let live=true;gen.listStyles(kind).then(r=>{if(live){setStyles(r);setStyle(s=>s??r.current.id);}},()=>{if(live)setStyles({options:[],current:null});});return()=>{live=false;};},[pack.revision,kind]);
    const sent=()=>style&&style!==styles?.current?.id?style:undefined;
    const close=()=>{if(!busy)gen.closeDialog();};
    if(!figure||!fig&&!outfit)return h(Modal,{title:(globalThis.__dshTavernT?.("assetPackFigureUi.9612faea") ?? "生图"),className:'ap-gen-dialog',onClose:close},h(EmptyState,{text:(globalThis.__dshTavernT?.("stageAssetPackGenUi.3df2fe99") ?? "服装已被删除")}));
    // 参考图: the 设定图 the backend attaches by rule (asset-generation.js prepare) — the 人物设定图 (unless the outfit's 设定图
    // no longer descends from it) and, for a 差分, the 服装设定图; a 头像 also its own 立绘 (fixed). Nothing stands in.
    // the base (figureBaseSettei on the host): the default outfit's 设定图, else an older identity board; not its own outfit's reference
    const baseOutfit=figure.outfits.find(o=>o.enabled!==false)||figure.outfits[0],identity=baseOutfit?.settei?{board:baseOutfit.settei,outfitKey:baseOutfit.key}:figure.identitySettei?{...figure.identitySettei,outfitKey:null}:null;
    const stale=!!identity&&(identity.outfitKey===outfit?.key||identity.outfitKey===null&&cellMode&&outfit.setteiParentVersion!==undefined&&outfit.setteiParentVersion!==identity.version);
    const sheetNow=adding&&genSheet&&!sheetFile,anyGen=!adding||sheetNow||genFirst;
    const defaults=[identity&&!fig&&!stale&&{id:'identity',hash:identity.board,name:identity.outfitKey?(globalThis.__dshTavernT?.("stageAssetPackGenUi.3f656792") ?? "默认服装设定图"):(globalThis.__dshTavernT?.("imagePromptStructureEditor.dded37aa") ?? "人物设定图")},cellMode&&outfit.settei&&{id:'settei',hash:outfit.settei,name:(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图")}].filter(r=>r&&!removed.includes(r.id));
    const fixed=cellMode&&kind==='avatar'&&ownSprite?{hash:ownSprite,name:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackSetupUi.905b50a5", { p0: row?.label||'' }) : ((row?.label||'')+'立绘'))}:null;
    const current=base&&(mode==='edit'||!removed.includes('current'))?base:null;
    const room=GEN_REF_LIMIT-defaults.length-(fixed?1:0)-(current?1:0)-uploads.length;
    const reason=cellMode&&kind==='sprite'&&!takes?GEN_REASONS.layered:cellMode&&kind==='avatar'&&!ownSprite&&!prompt.trim()&&!defaults.length&&!uploads.length&&!genSaid(look.face)&&!genSaid(look.upper(outfit.key))?GEN_REASONS.basis:
      mode==='edit'&&!prompt.trim()?GEN_REASONS.edit:redo&&!base?(globalThis.__dshTavernT?.("stageAssetPackGenUi.2bc3feae") ?? "这一格还没有图"):['running','queued'].includes(cell.state)?GEN_REASONS.busy:
      adding&&!name.trim()?(globalThis.__dshTavernT?.("stageAssetPackGenUi.7b169fa6") ?? "请填写服装名"):settei&&!prompt.trim()&&!defaults.length&&!uploads.length&&!genSaid(look.face)&&!genSaid(outfit&&look.upper(outfit.key))?GEN_REASONS.basis:'';
    const upload=file=>genReadUpload(file).then(u=>setUploads(list=>[...list,u])).catch(e=>setError(errorText(e)));
    // One request's input — the 画风 seam: this dialog's preset (an 改图 keeps the pack's), its references and omissions.
    const inputNow=async()=>{
      const references=[];
      if(current){const role=mode==='edit'?GEN_BASE_ROLE:GEN_CURRENT_ROLE;
        if(current.hash)references.push({hash:current.hash,role});else{const data=await gen.candidateData(current.job,cell.sheet?emotionId:null);references.push({base64:data.base64,mediaType:data.mediaType,role});}}
      for(const u of uploads)references.push({base64:u.base64,mediaType:u.mediaType,role:cellMode?GEN_POSE_ROLE:GEN_ART_ROLE});
      const omit=['identity','settei'].filter(id=>removed.includes(id)),text=texts.current.prompt.trim();
      return {...(text?{userPrompt:text}:{}),...(references.length?{references}:{}),...(omit.length?{omit}:{}),...(mode!=='edit'&&sent()?{style:sent()}:{})};
    };
    // 添加服装: the outfit is written once (a retry after a failed start does not add a second one), its uploaded 服装设定图
    // goes in, the page shows it; then the 服装设定图 is generated (its first 差分 follows its 采用), or that 差分 at once.
    const first=figure.outfits.find(o=>o.key===d.target.outfitKey)?.defaultEmotion??figure.emotions?.[0]?.id,firstRow=rows.find(r=>r.id===first),firstLabel=firstRow?.label||'';
    const addOutfit=async step=>{
      const t=texts.current;
      if(!made.current){
        const key=newResourceKey('outfit'),label=t.name.trim(),wearText=t.wear.trim();
        await commitFigure(figure.id,f=>({outfits:[...f.outfits,{key,label,enabled:lamp!=='off',...(first?{defaultEmotion:first}:{}),recall:{mode:lamp==='off'?'keyword':lamp,keywords:words}}]}));
        made.current=key;if(wearText)await look.writeUpper({key,label},wearText);if(sheetFile)await importSettei(figure.id,key,sheetFile);d.onOutfit?.(key);
      }
      const key=made.current,at=(k,extra={})=>({packId,figureId:figure.id,outfitKey:key,kind:k,...extra}),input=await inputNow();
      const firstText=firstRow?genBuiltPrompt(firstRow):'',firstFollow=first?[{kind:'avatar',emotionId:first,...(firstText?{userPrompt:firstText}:{}),...(sent()?{style:sent()}:{})}]:[];
      let job=true;step.sent=true;
      if(sheetNow)job=await gen.start(at('settei'),{...input,...(genFirst&&first?{followUp:[{kind:'sprite',emotionId:first,...(firstText?{userPrompt:firstText}:{}),...(sent()?{style:sent()}:{})},...firstFollow]}:{})});
      else if(genFirst&&first)job=await gen.start(at('sprite',{emotionId:first}),{...input,...(firstText?{userPrompt:firstText}:{}),followUp:firstFollow});
      if(job)gen.closeDialog();
    };
    // A failed start is said once, from gen.errors (startError below); only what fails before it is this dialog's own error.
    const sendCell=async step=>{
      const input=await inputNow();step.sent=true;
      const follow=out==='both'?{followUp:[{kind:'avatar',emotionId,...(input.userPrompt?{userPrompt:input.userPrompt}:{}),...(input.style?{style:input.style}:{})}]}:{};
      const job=await gen.start(target,{...input,...follow});
      if(job)gen.closeDialog();
    };
    const submit=()=>{if(busy||reason)return;setBusy(true);setError('');const step={sent:false};
      Promise.resolve().then(()=>adding?addOutfit(step):sendCell(step)).catch(e=>{if(!step.sent)setError(errorText(e));}).finally(()=>setBusy(false));};
    submitRef.current=submit;
    // 「存为默认」: this cell's own description (outfit.genPrompts[kind][差分], U4); the name-and-使用情景 default needs no entry.
    const saveDefault=()=>{const text=texts.current.prompt.trim(),k=kind;
      return commitFigure(figure.id,f=>({outfits:f.outfits.map(o=>{
        if(o.key!==outfit.key)return o;const all={...(o.genPrompts||{})},map={...(all[k]||{})};
        if(!text||text===genBuiltPrompt(row))delete map[row.id];else map[row.id]=text;
        if(Object.keys(map).length)all[k]=map;else delete all[k];
        const next={...o};if(Object.keys(all).length)next.genPrompts=all;else delete next.genPrompts;return next;})})).then(()=>setSaved(true),e=>setError(errorText(e)));};
    const writeLook=v=>look.writeFace(v).catch(e=>setError(errorText(e)));
    const writeWear=v=>look.writeUpper(outfit,v).catch(e=>setError(errorText(e)));
    const changeOut=next=>{const was=texts.current.prompt.trim();if(was===defaultPrompt.trim()&&row)setPrompt(genPromptFor(outfit,next==='avatar'?'avatar':'sprite',row));setOut(next);};
    const row_=(key,label,body,extra={})=>h(InlineRow,{key,label,help:extra.help,multiline:extra.multiline,wide:extra.multiline,className:'ap-gen-row ap-gd-row'+(extra.className?' '+extra.className:'')},body);
    const textField=(key,label,value,onCommit,placeholder,extra={})=>h(InlineField,{key,kind:'text',multiline:true,label,className:'ap-gen-row ap-gd-row ap-gd-text'+(extra.className?' '+extra.className:''),
      value,placeholder,maxLength:1000,trail:extra.trail,onCommit});
    const chip=(key,r,onRemove)=>h(GenRefChip,{key,binding,packId,hash:r.hash,url:r.url,name:r.name,wide:r.wide,onRemove});
    const refsRow=row_('refs',(globalThis.__dshTavernT?.("common.5149ae9c") ?? "参考图"),h('div',{className:'ap-gd-refs',role:'group','aria-label':(globalThis.__dshTavernT?.("common.5149ae9c") ?? "参考图")},
      defaults.map(r=>chip(r.id,{...r,wide:true},()=>setRemoved(x=>[...x,r.id]))),
      fixed&&chip('fixed',fixed),
      current&&chip('current',{hash:current.hash,url:current.job?baseUrl:null,name:mode==='edit'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.f0384172") ?? "底图"):settei?(globalThis.__dshTavernT?.("stageAssetPackGenUi.e464ded6") ?? "当前设定图"):kind==='avatar'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.0c1c9044") ?? "当前头像"):(globalThis.__dshTavernT?.("stageAssetPackGenUi.db4fb34a") ?? "当前立绘")},mode==='edit'?null:()=>setRemoved(x=>[...x,'current'])),
      uploads.map(u=>chip(u.id,{url:u.url,name:(globalThis.__dshTavernT?.("stageAssetPackGenUi.2286bd55") ?? "上传的图")},()=>setUploads(x=>x.filter(y=>y!==u)))),
      room>0&&h(CatAddTile,{label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.f961c4d8") ?? "上传参考图"),className:'ap-gd-ref-add',onClick:()=>refInput.current?.click?.()}),genFileInput(refInput,(globalThis.__dshTavernT?.("stageAssetPackGenUi.f961c4d8") ?? "上传参考图"),upload)),{multiline:true,className:'is-refs'});
    const said=list=>row_('said','',h('div',{className:'ap-gd-said-list'},list.map(([k,v,save])=>h(GenSaid,{key:k,name:k,value:v,onSave:save}))),{multiline:true,className:'is-said'});
    const lookSaid=[(globalThis.__dshTavernT?.("imageMain.325f68a1") ?? "外貌"),look.face,writeLook],wearSaid=outfit&&[(globalThis.__dshTavernT?.("stageAssetPackGenUi.dadca4a3") ?? "服装描述"),look.upper(outfit.key),writeWear];
    const changed=cellMode&&mode!=='edit'&&prompt.trim()!==defaultPrompt.trim();
    const promptTrail=changed?h('span',{className:'ap-gd-prompt-acts'},h(IconButton,{icon:'reset',label:(globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认"),onClick:()=>setPrompt(defaultPrompt)}),
        h('button',{type:'button',className:'ap-inline-link ap-gd-save-default',title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.23d1fafb", { p0: row?.label||'' }) : ('存为「'+(row?.label||'')+'」的默认描述')),onClick:saveDefault},(globalThis.__dshTavernT?.("stageAssetPackGenUi.9ba22009") ?? "存为默认"))):
      saved?h('span',{className:'ap-gd-prompt-acts ap-gd-saved',role:'status'},h(Glyph,{name:'check'}),(globalThis.__dshTavernT?.("stageAssetPackGenUi.8eff6a10") ?? "已存为默认")):null;
    const extra=textField('prompt',mode==='edit'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.1f22bc4a") ?? "想改哪里"):(globalThis.__dshTavernT?.("stageAssetPackGenUi.41730561") ?? "额外要求"),prompt,setPrompt,mode==='edit'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.061d38b2") ?? "例：领巾换成红色，其余不变"):cellMode?(globalThis.__dshTavernT?.("stageAssetPackGenUi.7c055531") ?? "例：双手叉腰，气鼓鼓地瞪着前方"):(globalThis.__dshTavernT?.("stageAssetPackGenUi.cb665fce") ?? "角度、细节…"),{className:'is-prompt',trail:promptTrail});
    // 画风: the image plugin's presets (实验 marked); a pack default the plugin no longer has is named as gone, never replaced.
    const packStyle=styles?.current?.id,styleOptions=[...(styles?.card?.styles||[]).map(s=>({value:s.id,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.1092bc97", { p0: s.name }) : (s.name+'（随卡）'))})),...(styles?.pack?.styles||[]).map(s=>({value:s.id,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.d3b4afaf", { p0: s.name }) : (s.name+'（随包）'))})),
      ...(styles?.options||[]).map(s=>({value:s.id,label:s.name+(s.experimental?(globalThis.__dshTavernT?.("assetPackStyleUi.cc6d0258") ?? "（实验）"):'')}))].filter((o,i,all)=>all.findIndex(x=>x.value===o.value)===i)
      .map(o=>o.value===packStyle?{...o,note:genStyleFromText(styles.current.from)}:o);
    // The pack's own background style is not a preset: it shows as its name and stays the default.
    if(packStyle&&!styleOptions.some(o=>o.value===packStyle)&&packStyle!=='no-style')styleOptions.unshift({value:packStyle,label:styles.current.name,note:genStyleFromText(styles.current.from)});
    // 无画风 is 'no-style' (the prompt as written): not a menu item but the field's empty state, reached with 清除画风.
    const plain=style==='no-style';
    if(style&&styles&&!plain&&!styleOptions.some(o=>o.value===style))styleOptions.push({value:style,label:(globalThis.__dshTavernT?.("assetPackStyleUi.c4cf694b") ?? "这个画风不在了，请另选")});
    // The default's source is grey text after its value (来自卡 / 来自素材包 / 来自配图插件).
    const styleRow=mode!=='edit'&&anyGen&&style&&h(InlineField,{key:'style',kind:'menu',label:(globalThis.__dshTavernT?.("assetPackStyleUi.9a534147") ?? "画风"),help:h(Help,{text:GEN_HELP.style,label:(globalThis.__dshTavernT?.("assetPackStyleUi.ec73d03c") ?? "画风 说明")}),className:'ap-gen-row ap-gd-row is-style',value:style,
      options:styleOptions,onCommit:setStyle,placeholder:(globalThis.__dshTavernT?.("assetPackStyleUi.d1a435e2") ?? "无画风"),
      trail:h(React.Fragment,null,style===packStyle&&styles?.current&&h('span',{className:'ap-gd-style-from'},genStyleFromText(styles.current.from)),
        !plain&&h(IconButton,{icon:'remove',label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.cabb4fd8") ?? "清除画风"),className:'ap-icon-button is-danger ap-gd-style-clear',onClick:()=>setStyle('no-style')}),
        style!==packStyle&&saveStyle?h('button',{type:'button',className:'ap-inline-link ap-gd-style-save',onClick:()=>saveStyle(style,styles?.current?.use).catch(e=>setError(errorText(e)))},(globalThis.__dshTavernT?.("stageAssetPackGenUi.8010130e") ?? "设为本包默认")):null)});
    let fields,side=null,footChecks=null;
    if(adding){
      // 添加服装: the 服装设定图 slot on the left (将生成, or an uploaded one); the fields on the right; a
      // reference picture for this one request is an upload icon inside 服装描述, its thumbnails under it; the two steps by the button.
      const pickSheet=()=>sheetInput.current?.click?.();
      side=h('div',{className:'ap-gd-side'},
        h('div',{className:'ap-gd-sheet-slot','data-state':sheetFile?'file':sheetNow?'gen':'empty'},
          sheetFile?h(React.Fragment,null,sheetUrl?.file===sheetFile?h('img',{src:sheetUrl.url,alt:'',draggable:false}):h(Glyph,{name:'note'}),
              h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.c14132ed") ?? "移除服装设定图"),className:'ap-icon-button ap-gw-round ap-gd-sheet-x',onClick:()=>setSheetFile(null)})):
            h(React.Fragment,null,sheetNow&&h('span',{className:'ap-gd-sheet-gen'},h(Glyph,{name:'spark'}),h('span',null,(globalThis.__dshTavernT?.("stageAssetPackGenUi.c0fbc4b7") ?? "将生成服装设定图"))),
              h('button',{type:'button',className:'ap-inline-link ap-gd-sheet-up',onClick:pickSheet},h(Glyph,{name:'upload'}),(globalThis.__dshTavernT?.("stageAssetPackGenUi.9e53e3ca") ?? "上传设定图")))),
        h('span',{className:'ap-gd-side-cap'},(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图"),h(Help,{text:GEN_HELP.outfit,label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.9541fd53") ?? "服装设定图 说明")})),
        genFileInput(sheetInput,(globalThis.__dshTavernT?.("stageAssetPackGenUi.c64c47b7") ?? "上传服装设定图"),setSheetFile));
      const refUp=anyGen&&room>0&&h(IconButton,{icon:'upload',label:GEN_HELP.wearRef,className:'ap-icon-button ap-gd-wear-ref',onClick:()=>refInput.current?.click?.()});
      const minis=anyGen&&(defaults.length>0||uploads.length>0)&&h('div',{key:'refs',className:'ap-gd-refs is-mini',role:'group','aria-label':(globalThis.__dshTavernT?.("common.5149ae9c") ?? "参考图")},
        defaults.map(r=>h(GenRefChip,{key:r.id,binding,packId,hash:r.hash,name:r.name,wide:true,bare:true,onRemove:()=>setRemoved(x=>[...x,r.id])})),
        uploads.map(u=>h(GenRefChip,{key:u.id,binding,packId,url:u.url,name:(globalThis.__dshTavernT?.("stageAssetPackGenUi.be10391c") ?? "上传的参考图"),bare:true,onRemove:()=>setUploads(x=>x.filter(y=>y!==u))})));
      fields=[
        h(InlineField,{key:'name',kind:'text',label:(globalThis.__dshTavernT?.("common.0d08863a") ?? "服装名"),className:'ap-gen-row ap-gd-row',value:name,placeholder:(globalThis.__dshTavernT?.("stageAssetPackGenUi.052738e5") ?? "例：冬装"),maxLength:24,onCommit:v=>setName(v.trim())}),
        textField('wear',(globalThis.__dshTavernT?.("stageAssetPackGenUi.dadca4a3") ?? "服装描述"),wear,setWear,(globalThis.__dshTavernT?.("stageAssetPackGenUi.d706f6cf") ?? "款式、颜色、材质…"),{className:'is-wear',trail:refUp||null}),
        minis,genFileInput(refInput,(globalThis.__dshTavernT?.("stageAssetPackGenUi.f961c4d8") ?? "上传参考图"),upload),
        h(InlineField,{key:'words',kind:'chips',label:(globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"),controlLabel:(globalThis.__dshTavernT?.("assetPackFigureUi.0903d77a") ?? "服装触发词"),className:'ap-gen-row ap-gd-row is-words',value:words,split:splitKeywords,validate:keywordProblem,onCommit:setWords}),
        row_('lamp',(globalThis.__dshTavernT?.("imageLegacyWorldbook.f67f1852") ?? "触发方式"),h(LampMenu,{label:(globalThis.__dshTavernT?.("imageLegacyWorldbook.f67f1852") ?? "触发方式"),named:true,mode:lamp,onChange:setLamp})),
        styleRow];
      footChecks=h('span',{className:'ap-gd-checks ap-gd-foot-checks',role:'group','aria-label':(globalThis.__dshTavernT?.("common.4aa23063") ?? "生成")},!sheetFile&&genCheck(genSheet,setGenSheet,(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图")),firstLabel&&genCheck(genFirst,setGenFirst,(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.dba81b9a", { p0: firstLabel }) : ('「'+firstLabel+'」立绘＋头像'))),
        !sheetFile&&firstLabel&&h(Help,{text:GEN_HELP.first(firstLabel),label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.6b51cdec") ?? "生成 说明")}));
    }
    else if(settei)fields=[fig?textField('face',(globalThis.__dshTavernT?.("imageMain.325f68a1") ?? "外貌"),look.face,writeLook,(globalThis.__dshTavernT?.("stageAssetPackGenUi.c0287c46") ?? "发色、瞳色、身材…")):textField('wear',(globalThis.__dshTavernT?.("stageAssetPackGenUi.dadca4a3") ?? "服装描述"),look.upper(outfit.key),writeWear,(globalThis.__dshTavernT?.("stageAssetPackGenUi.d706f6cf") ?? "款式、颜色、材质…")),
      refsRow,!fig&&said([lookSaid]),extra,styleRow];
    else fields=[outs.length>1&&row_('out',(globalThis.__dshTavernT?.("stageAssetPackGenUi.ded698ae") ?? "输出"),h(Segmented,{className:'ap-gen-views',label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.ded698ae") ?? "输出"),value:out,onChange:changeOut,options:outs})),refsRow,said([lookSaid,wearSaid]),extra,styleRow];
    const startKey=target?genKey(target):made.current?genKey(sheetNow?{kind:'settei',figureId:figure.id,outfitKey:made.current}:{kind:'sprite',figureId:figure.id,outfitKey:made.current,emotionId:first}):'';
    const startError=startKey&&gen.errors[startKey]&&!gen.pending[startKey]?gen.errors[startKey]:'';
    const title=adding?(globalThis.__dshTavernT?.("assetPackFigureUi.f0ec85b3") ?? "添加服装"):(globalThis.__dshTavernT?.("assetPackFigureUi.9612faea") ?? "生图"),verb=mode==='redraw'?(globalThis.__dshTavernT?.("common.628ea455") ?? "重画"):mode==='edit'?(globalThis.__dshTavernT?.("imageMedia.ea9c737c") ?? "改图"):adding?(sheetNow||genFirst?(globalThis.__dshTavernT?.("stageAssetPackGenUi.4f497203") ?? "添加并生成"):(globalThis.__dshTavernT?.("common.94191ce2") ?? "添加")):(globalThis.__dshTavernT?.("common.4aa23063") ?? "生成");
    const sub=adding?figure.name:fig?genWhere(figure.name,(globalThis.__dshTavernT?.("imagePromptStructureEditor.dded37aa") ?? "人物设定图"),redo&&(globalThis.__dshTavernT?.("common.628ea455") ?? "重画")):settei?genWhere(figure.name,outfit.label,(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图"),redo&&(globalThis.__dshTavernT?.("common.628ea455") ?? "重画")):
      genWhere(figure.name,outfit.label,row?.label,mode==='redraw'?(globalThis.__dshTavernT?.("common.628ea455") ?? "重画"):mode==='edit'?(globalThis.__dshTavernT?.("imageMedia.ea9c737c") ?? "改图"):'');
    const head=h('header',{className:'ap-gen-sheet-head'},h('h2',null,title),h('span',{className:'ap-gen-sheet-meta'},sub),settei&&h(Help,{text:fig?GEN_HELP.figure:GEN_HELP.outfit,label:(fig?(globalThis.__dshTavernT?.("imagePromptStructureEditor.dded37aa") ?? "人物设定图"):(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图"))+(globalThis.__dshTavernT?.("stageAssetPackGenUi.147fb199") ?? " 说明")}),
      h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),disabled:busy,onClick:close}));
    const foot=h('footer',{className:'ap-gen-foot ap-gd-foot'},footChecks,target&&h(GenPeek,{load:()=>inputNow().then(input=>gen.previewPrompt(target,input)),styleName:id=>styleOptions.find(o=>o.value===id)?.label||id}),busy&&h('span',{className:'ap-busy'},h(Spinner),(globalThis.__dshTavernT?.("assetPackFigureUi.a822c087") ?? "正在发送…")),
      h(Button,{disabled:busy,onClick:close},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),h(Button,{primary:true,className:'ap-primary ap-gd-go',disabled:busy||!!reason,title:reason||'Ctrl+Enter',onClick:submit},verb!=='添加'&&h(Glyph,{name:'spark'}),verb));
    return h(Modal,{title:title+' · '+sub,className:'ap-gen-dialog',frame:{'data-mode':mode},onClose:close,busy,head,foot,initialFocus:'dialog'},
      h('div',{className:'ap-gd-body','data-mode':mode,onKeyDown:e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();e.target?.blur?.();setTimeout(()=>submitRef.current(),0);}}},
        side,h('div',{className:'ap-gd-fields'},...fields.filter(Boolean),
          gen.problem&&h('p',{className:'ap-gen-problem',role:'alert'},h(Glyph,{name:'warning'}),h('span',null,gen.problem)),
          reason&&reason!==GEN_REASONS.edit&&!(adding&&!name.trim())&&h('p',{className:'ap-gen-reason'},reason),
          startError&&!gen.problem&&h('p',{className:'ap-alert',role:'alert'},startError),
          error&&h('p',{className:'ap-alert',role:'alert'},h(Glyph,{name:'warning'}),error))));
  }
  // ---------- The large view (查看大图) and the background / eight-face requests ----------
  // Desktop: the picture large on the left, checks / references beside it, actions at the foot. Phone: a full-screen
  // sheet — picture, then the rest, actions pinned to the bottom. A figure picture's 重画 / 改图 go to the dialog.
  function GenSheet({gen,binding,pack,importSettei}) {
    const {target,input}=gen.sheet,packId=pack.manifest.id,key=genKey(target),kind=target.kind;
    const [busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[redrawing,setRedrawing]=React.useState(false),[note,setNote]=React.useState('');
    const [words,setWords]=React.useState([]);
    const [changed,setChanged]=React.useState(false),[view,setView]=React.useState('slices'),[prompt,setPrompt]=React.useState('');
    const job=gen.jobFor(target),pend=gen.pending[key],startError=!pend&&(gen.errors[key]||gen.sheet.error);
    const state=pend||job?.status==='running'?'running':job?.status==='candidate'?'candidate':job?.status==='save_failed'?'save_failed':job?.status==='failed'?'failed':'idle';
    const elapsed=useElapsed(job?.createdAt,state==='running');
    let title='',meta='',hash=null,figure=null,outfit=null,asset=null,ready=true,reason='';
    if(kind==='background'){asset=target.assetId?pack.manifest.assets.find(a=>a.kind==='backgrounds'&&a.id===target.assetId):null;title=asset?.name||(globalThis.__dshTavernT?.("assetPackUi.10d62340") ?? "新背景");hash=asset?.media||null;}
    else{
      figure=pack.figures?.[target.figureId];outfit=figure?.outfits.find(o=>o.key===target.outfitKey);meta=outfit?.label||'';
      const manifest=outfit?.sprite&&pack.sprites?.[outfit.sprite.manifestKey],emotion=figure&&figureEditorEmotions(figure).find(r=>r.id===target.emotionId)?.label||'';
      title=kind==='settei'?(globalThis.__dshTavernT?.("common.add5c88f") ?? "设定图"):kind==='avatar-sheet'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.3dfc14b1") ?? "八个表情头像"):emotion+(kind==='sprite'?(globalThis.__dshTavernT?.("assetPackFigureUi.3ba83ed2") ?? "立绘"):(globalThis.__dshTavernT?.("assetPackFigureUi.4ceeeb31") ?? "头像"));
      hash=kind==='settei'?outfit?.settei:kind==='sprite'?genOwnSprite(outfit,manifest,target.emotionId):kind==='avatar'?outfit?.avatars?.[outfitImageId(outfit,target.emotionId)]:null;
      reason=kind==='avatar-sheet'&&!genOwnSprite(outfit,manifest,genDefaultId(figure,outfit))&&!outfit?.settei?GEN_REASONS.sheet:'';
      ready=!reason;
    }
    const figureKind=['sprite','avatar','settei'].includes(kind),transparent=['sprite','avatar','avatar-sheet'].includes(kind),candidate=job?.candidate,sheetSlices=candidate?.slices||null;
    const run=fn=>{setBusy(true);setError('');return Promise.resolve().then(fn).catch(e=>setError(errorText(e))).finally(()=>setBusy(false));};
    const close=()=>{if(!busy)gen.closeSheet();};
    const dialog=mode=>{gen.closeSheet();gen.openDialog(target,{mode});};
    const accept=opts=>run(async()=>{
      try{await gen.accept(job,{...opts,keywords:words});gen.closeSheet();}
      catch(e){if(e.code==='TARGET_CHANGED'){setChanged(true);return;}throw e;}
    });
    // A failed start is shown from gen.errors (one place), not repeated here.
    const generate=()=>run(async()=>{
      if(figureKind){dialog('gen');return;}
      if(kind!=='background'){await gen.start(target,input).catch(()=>{});return;}
      await gen.start(target,{userPrompt:prompt.trim()}).catch(()=>{});
    });
    const drop=()=>run(async()=>{await gen.reject(job);gen.closeSheet();});
    const references=job?.references||[];
    const first=figure&&genDefaultId(figure,outfit);
    const refName=r=>r.redraw?(globalThis.__dshTavernT?.("common.b9f734ae") ?? "上一张"):r.hash===figure?.identitySettei?.board?(globalThis.__dshTavernT?.("imagePromptStructureEditor.dded37aa") ?? "人物设定图"):r.hash!==outfit?.settei&&figure?.outfits.some(o=>o.settei===r.hash)?(globalThis.__dshTavernT?.("stageAssetPackGenUi.3f656792") ?? "默认服装设定图"):r.hash===figure?.identitySettei?.parts?(globalThis.__dshTavernT?.("stageAssetPackGenUi.6c94780d") ?? "人物设定图·配件"):r.hash===outfit?.settei?(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图"):r.hash===outfit?.setteiParts?(globalThis.__dshTavernT?.("stageAssetPackGenUi.7b9b322a") ?? "服装设定图·配件"):r.hash===outfit?.avatars?.[first]?(globalThis.__dshTavernT?.("stageAssetPackGenUi.0f3b51f6") ?? "首个差分头像"):r.purpose==='emotion-sprite'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.a17faf41") ?? "同差分立绘"):(globalThis.__dshTavernT?.("common.5149ae9c") ?? "参考图");
    // The stage: progress, the candidate (a sheet as its eight cut cells or whole), the failure, or the current picture.
    const sliceWarnings=sheetSlices?Object.entries(sheetSlices).flatMap(([id,s])=>(s.checks?.warnings||[]).map(w=>({...w,id}))):[];
    const names=figure?Object.fromEntries(figureEditorEmotions(figure).map(r=>[r.id,r.label])):{};
    const stage=state==='running'?h('div',{className:'ap-gen-wait',role:'status'},h('span',{className:'ap-gen-wait-spin'},h(Spinner,{key:'wait',fill:true})),
        h('strong',null,pend==='queued'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.a62ed2cf") ?? "排队等待"):pend?(globalThis.__dshTavernT?.("stageAssetPackGenUi.a1121121") ?? "正在发送"):(globalThis.__dshTavernT?.("common.5f57664c") ?? "正在生成")),!pend&&h('span',{className:'ap-gen-time'},elapsed),!pend&&gen.models[job?.jobId]&&h('small',null,gen.models[job.jobId])):
      state==='candidate'?(kind==='avatar-sheet'&&sheetSlices&&view==='slices'?h('div',{className:'ap-gen-slices'},(job.target.emotionIds||[]).map((id,i)=>id?h('figure',{key:id,className:'ap-gen-slice'},
          h('span',{className:'ap-gen-slice-art'},h(CandidateArt,{gen,jobId:job.jobId,emotionId:id}),(sheetSlices[id]?.checks?.warnings||[]).length>0&&h('span',{className:'ap-gen-flag',title:sheetSlices[id].checks.warnings.map(w=>w.message).join('\n')},h(Glyph,{name:'warning'}))),
          h('figcaption',null,names[id]||id)):h('span',{key:'skip'+i,className:'ap-gen-slice is-skip'}))):h(CandidateArt,{gen,jobId:job.jobId,className:'ap-gen-full'})):
      state==='failed'||state==='save_failed'?h('div',{className:'ap-gen-wait is-failed',role:'alert'},h(Glyph,{name:'warning'}),h('p',null,job?.error?.message||(globalThis.__dshTavernT?.("pluginExtensions.64ba75d9") ?? "生成失败"))):
      hash?h(Thumb,{key:hash,binding,packId,hash,label:title,className:'ap-gen-full'}):h('span',{className:'ap-gen-empty'},h(Glyph,{name:'spark'}));
    const sideWarnings=candidate?[...(candidate.checks?.warnings||[]),...Object.values(sliceWarnings.reduce((acc,w)=>{(acc[w.code]||=({...w,ids:[]})).ids.push(w.id);return acc;},{})).map(w=>({...w,label:(GEN_WARNINGS[w.code]||w.message)+'：'+w.ids.map(id=>names[id]||id).join('、')}))]:[];
    const replaces=kind==='avatar-sheet'&&outfit?(job?.target.emotionIds||[]).filter(id=>id&&outfit.avatars?.[outfitImageId(outfit,id)]).length:0;
    // with nothing to say beside it (a picture just being looked at), the picture
    // takes the whole width, so a landscape 设定图 is not letterboxed into a tall empty stage.
    const side=[
      gen.problem&&h('p',{className:'ap-gen-problem',role:'alert'},h(Glyph,{name:'warning'}),h('span',null,gen.problem)),
      state==='candidate'&&h(GenWarnings,{warnings:sideWarnings}),
      state==='candidate'&&sheetSlices&&candidate.avatarByteLimit&&h('p',{className:'ap-gen-reason'},'请在采用前下载整张原图。超过 '+candidate.avatarByteLimit/1024**2+' MiB 的切片将尝试优化，原切片可在关闭本窗口前下载。'),
      state==='candidate'&&kind==='avatar'&&candidate?.size>candidate?.avatarByteLimit&&h('p',{className:'ap-gen-reason'},avatarDeadline),
      state==='candidate'&&kind==='background'&&!target.assetId&&h(InlineField,{kind:'chips',label:(globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"),controlLabel:(globalThis.__dshTavernT?.("stageAssetPackGenUi.b73b68b6") ?? "背景触发词"),className:'ap-gen-row is-words',value:words,split:splitKeywords,validate:keywordProblem,onCommit:setWords,help:h(Help,{text:(globalThis.__dshTavernT?.("stageAssetPackGenUi.d970ecd7") ?? "填写 3–6 个正文里会出现的短词，如：教室、黄昏、樱花。"),label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.20d7e8e1") ?? "触发词说明")})}),
      state==='candidate'&&['sprite','avatar'].includes(kind)&&h('div',{className:'ap-gen-tones','data-shape':kind},['light','dark'].map(tone=>h('span',{key:tone,className:'ap-gen-tone','data-tone':tone,title:tone==='light'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.18080c70") ?? "浅色底"):(globalThis.__dshTavernT?.("stageAssetPackGenUi.952e1980") ?? "深色底")},h(CandidateArt,{gen,jobId:job.jobId})))),
      state==='candidate'&&kind==='avatar-sheet'&&sheetSlices&&h(Segmented,{className:'ap-gen-view',label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.71b6771b") ?? "显示"),value:view,onChange:setView,options:[['slices',(globalThis.__dshTavernT?.("stageAssetPackGenUi.1ab4d03c") ?? "切开")],['whole',(globalThis.__dshTavernT?.("assetPackEntryUi.cd0f3ad8") ?? "原图")]]}),
      replaces>0&&state==='candidate'&&h('p',{className:'ap-gen-reason'},(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.1916f76b", { p0: replaces }) : ('采用会替换已有的 '+replaces+' 个头像。'))),
      state==='candidate'&&job?.userPrompt&&h('div',{className:'ap-gen-used'},h('span',{className:'ap-prop-key'},(globalThis.__dshTavernT?.("common.2f0bb123") ?? "提示词")),h('p',{className:'ap-gen-used-text'},job.userPrompt)),
      references.length>0&&state!=='idle'&&h('div',{className:'ap-gen-used'},h('span',{className:'ap-prop-key'},(globalThis.__dshTavernT?.("stageAssetPackGenUi.a1880f69") ?? "参考")),h('div',{className:'ap-gen-refs'},references.map((r,i)=>h('span',{key:i,className:'ap-gen-ref is-static',title:refName(r)},
        r.hash&&pack.manifest.blobs?.[r.hash]?h(Thumb,{binding,packId,hash:r.hash,label:refName(r),className:'ap-gen-ref-art'}):h(Glyph,{name:'note'}))))),
      kind==='background'&&(state==='idle'||state==='failed')&&h('label',{className:'ap-gen-field'},h('span',{className:'ap-prop-key'},(globalThis.__dshTavernT?.("stageAssetPackGenUi.7d64df90") ?? "想要什么样的背景")),
        h(TextArea,{className:'ap-gen-text',rows:4,maxLength:4000,autoFocus:true,value:prompt,placeholder:(globalThis.__dshTavernT?.("stageAssetPackGenUi.db86c139") ?? "例：黄昏的教室，窗外有樱花"),onChange:setPrompt})),
      redrawing&&h('label',{className:'ap-gen-field'},h('span',{className:'ap-prop-key'},(globalThis.__dshTavernT?.("stageAssetPackGenUi.1f22bc4a") ?? "想改哪里")),
        h(TextArea,{className:'ap-gen-text',rows:3,maxLength:1000,autoFocus:true,value:note,placeholder:(globalThis.__dshTavernT?.("stageAssetPackGenUi.fc566f68") ?? "例：蝴蝶结换成红色，头发再长一点"),onChange:setNote})),
      changed&&h('p',{className:'ap-gen-reason'},(globalThis.__dshTavernT?.("stageAssetPackGenUi.6d3f5184") ?? "这里已经换了一张图。")),
      !ready&&state==='idle'&&h('p',{className:'ap-gen-reason'},reason),
      startError&&h('p',{className:'ap-alert',role:'alert'},startError),
      error&&h('p',{className:'ap-alert',role:'alert'},error)].filter(Boolean);
    const sliced=kind!=='avatar-sheet'||!!sheetSlices;
    const actions=state==='running'?[h(Button,{key:'cancel',disabled:busy||pend==='starting',onClick:()=>run(()=>pend==='queued'?gen.dequeue(target):gen.cancel(job))},pend==='queued'?(globalThis.__dshTavernT?.("assetPackFigureUi.e905f50a") ?? "取消排队"):(globalThis.__dshTavernT?.("stageAssetPackGenUi.4268b9f8") ?? "取消生成"))]:
      state==='candidate'&&redrawing?[h(Button,{key:'back',disabled:busy,onClick:()=>{setRedrawing(false);setNote('');}},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),h(Button,{key:'go',primary:true,disabled:busy||!note.trim(),onClick:()=>run(async()=>{await gen.redraw(job,note.trim());setRedrawing(false);setNote('');})},(globalThis.__dshTavernT?.("common.628ea455") ?? "重画"))]:
      state==='candidate'?[h(Button,{key:'no',className:'ap-gen-no',disabled:busy,onClick:drop},(globalThis.__dshTavernT?.("assetPackFigureUi.adbe2468") ?? "不要")),
        h(Button,{key:'down',disabled:busy,onClick:()=>run(()=>gen.download(job,(figure?figure.name+'-'+meta+'-':'')+title))},(globalThis.__dshTavernT?.("common.2b9d0131") ?? "下载")),
        figureKind?h(Button,{key:'redraw',disabled:busy,onClick:()=>dialog('redraw')},(globalThis.__dshTavernT?.("assetPackFigureUi.867d9168") ?? "重画…")):h(Button,{key:'redraw',disabled:busy,onClick:()=>setRedrawing(true)},(globalThis.__dshTavernT?.("pluginExtensions.357d6043") ?? "按意见重画")),
        changed?h(Button,{key:'replace',primary:true,disabled:busy,onClick:()=>accept({replace:true})},(globalThis.__dshTavernT?.("stageAssetPackGenUi.2196f713") ?? "仍用这张替换")):h(Button,{key:'yes',primary:true,disabled:busy||!sliced,title:sliced?undefined:(globalThis.__dshTavernT?.("stageAssetPackGenUi.577fc698") ?? "这张图不能自动切开"),onClick:()=>accept()},kind==='avatar-sheet'?(globalThis.__dshTavernT?.("stageAssetPackGenUi.53a5f775") ?? "采用全部"):(globalThis.__dshTavernT?.("assetPackFigureUi.36545691") ?? "采用"))]:
      state==='save_failed'?[h(Button,{key:'no',className:'ap-gen-no',disabled:busy,onClick:drop},(globalThis.__dshTavernT?.("assetPackFigureUi.adbe2468") ?? "不要")),h(Button,{key:'save',primary:true,disabled:busy,onClick:()=>run(()=>gen.retrySave(job))},(globalThis.__dshTavernT?.("stageAssetPackGenUi.c47e2636") ?? "重试保存"))]:
      state==='failed'?[h(Button,{key:'ok',disabled:busy,onClick:()=>run(async()=>{if(job)await gen.reject(job);gen.closeSheet();})},(globalThis.__dshTavernT?.("common.cb63c62e") ?? "知道了")),h(Button,{key:'again',primary:true,disabled:busy||kind==='background'&&!prompt.trim(),onClick:generate},figureKind?(globalThis.__dshTavernT?.("stageAssetPackGenUi.99cf86aa") ?? "调整后重试…"):(globalThis.__dshTavernT?.("common.2e190570") ?? "重新生成"))]:
      [kind==='settei'&&h(UploadButton,{key:'upload',label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.9e53e3ca") ?? "上传设定图"),text:(globalThis.__dshTavernT?.("stageAssetPackGenUi.254eba9b") ?? "上传替换"),disabled:busy,onFile:file=>run(()=>importSettei(target.figureId,target.outfitKey,file))}),
        figureKind&&hash?h(Button,{key:'edit',disabled:busy,onClick:()=>dialog('edit')},(globalThis.__dshTavernT?.("assetPackFigureUi.c4447996") ?? "改图…")):null,
        h(Button,{key:'go',primary:true,disabled:busy||!ready||kind==='background'&&!prompt.trim(),title:ready?undefined:reason,onClick:figureKind&&hash?()=>dialog('redraw'):generate},h(Glyph,{name:'spark'}),figureKind?(hash?(globalThis.__dshTavernT?.("assetPackFigureUi.867d9168") ?? "重画…"):(globalThis.__dshTavernT?.("assetPackFigureUi.88422b28") ?? "生成…")):hash?(globalThis.__dshTavernT?.("common.2e190570") ?? "重新生成"):(globalThis.__dshTavernT?.("common.4aa23063") ?? "生成"))];
    const head=h('header',{className:'ap-gen-sheet-head'},h('h2',null,title),meta&&h('span',{className:'ap-gen-sheet-meta'},meta),h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),disabled:busy,onClick:close}));
    return h(React.Fragment,null,
      h(Modal,{title:title+(meta?' · '+meta:''),className:'ap-gen-sheet'+(side.length?'':' is-wide'),onClose:close,busy,head,initialFocus:'dialog',
          foot:h('footer',{className:'ap-gen-foot'},busy&&h('span',{className:'ap-busy'},h(Spinner),(globalThis.__dshTavernT?.("common.ce9fd54c") ?? "正在处理…")),actions)},
        h('div',{className:'ap-gen-stage','data-kind':kind,'data-checker':transparent&&(state==='candidate'||state==='idle'&&hash)?true:undefined},stage),
        side.length>0&&h('div',{className:'ap-gen-side'},...side)));
  }
  // ---------- The 生图 page ----------
  // Outfits on top, the 差分 wall below, icon-led and compact. 人物: a 设定块 (the 人物设定图 slot + 外貌 as one inline line).
  // 服装: tiles, the selected one ringed (the page's one outfit choice, shared with 编辑); a dashed ＋ opens 添加服装.
  // 「服装名」: its one heading tool — ✦ⁿ 生成缺少的差分 (no dialog, U2), ✓ⁿ 全部采用, or the batch's n/m ■ — and its 设定块
  // (服装设定图 + 服装描述). 差分 N: a tile per 差分, the 立绘 to the chest with its 头像 in the corner. A tile opens its menu
  // (下载 / 重画… / 设为默认 / 上传图片 / 删除); a missing one is a dashed ✦ that opens the dialog, with ↩ 使用回退 in its corner; a new
  // picture waits on its tile with the ✕｜✓ pill. The first visit shows one coach mark where to start.
  function genOutfitArt(binding,pack,figure,outfit) {
    outfit=figureOutfitView(figure,outfit);
    const packId=pack.manifest.id,manifest=outfit?.sprite&&pack.sprites?.[outfit.sprite.manifestKey],bust=outfit&&outfitHead(outfit,manifest);
    if(bust)return h(BustArt,{binding,packId,bust,figure,frame:CAST_FACE});
    const face=outfit&&selectPackAvatar({outfit,manifest,defaultEmotion:genDefaultId(figure,outfit)});
    if(face)return h(Thumb,{binding,packId,hash:face.hash,crop:face.crop,label:outfit.label,className:'ap-gen-outfit-thumb'});
    if(outfit?.settei)return h(Thumb,{binding,packId,hash:outfit.settei,label:outfit.label,className:'ap-gen-outfit-thumb'});
    return h(Silhouette,{figure});
  }
  const genOutfitKind=(pack,outfit)=>outfitHead(outfit,outfit?.sprite&&pack.sprites?.[outfit.sprite.manifestKey])?'bust':'thumb';
  const GEN_COACH='dsh-tavern:gen-coach';
  const genCoachSeen=()=>{try{return typeof localStorage!=='undefined'&&localStorage.getItem(GEN_COACH)==='1';}catch(_){return false;}};
  const genCoachDone=()=>{try{localStorage.setItem(GEN_COACH,'1');}catch(_){}};
  // A new picture's decision: one pill — ✕ quiet, ✓ filled — at the foot of its tile (or beside its 设定图 slot).
  const GenDecide=({label,onNo,onYes,id,busy})=>h('span',{className:'ap-gw-decide',role:'group','aria-label':label},
    h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("assetPackFigureUi.adbe2468") ?? "不要"),className:'ap-icon-button ap-gw-no','data-gen-decide':'no-'+id,disabled:busy,onClick:onNo}),
    h(IconButton,{icon:'check',label:(globalThis.__dshTavernT?.("assetPackFigureUi.36545691") ?? "采用"),className:'ap-icon-button ap-gw-yes','data-gen-decide':'yes-'+id,disabled:busy,onClick:onYes}));
  const genFlagText=cell=>cell.state==='failed'?genFailTitle(cell):[cell.error&&(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackFigureUi.8cc3a46c", { p0: cell.error }) : ('采用失败：'+cell.error)),...(cell.warnings||[]).map(w=>w.message)].filter(Boolean).join('\n');
  const genFlag=cell=>(cell.state==='failed'||cell.error||cell.warnings?.length>0)&&h('span',{className:'ap-gen-flag',title:genFlagText(cell)},h(Glyph,{name:'warning'}));
  // A waiting picture's ⚠ sits beside it, not on it: hovering or tapping it says what the check found (or why 采用 failed).
  const GenWarn=({cell})=>cell.error||cell.warnings?.length>0?h(Help,{label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.eafce689") ?? "检查结果"),face:h(Glyph,{name:'warning'}),faceClassName:'ap-gw-warn',text:h('span',{className:'ap-gw-warn-text'},genFlagText(cell))}):null;
  const genItem=(icon,text,onClick,extra={})=>h(MenuItem,{key:text,danger:extra.danger,onClick},h(Glyph,{name:icon}),h('span',null,text));
  // ---------- One generation flow for 编辑 and 生图 ----------
  // A 差分 tile's waiting pictures (`cells`: its 立绘 / 头像 cells on show) are decided by the one ✕｜✓ pill; an eight-face
  // sheet waiting for this 差分 opens its large view instead.
  function GenTileDecide({gen,cells,label,id,run,acceptAll}) {
    const waiting=cells.filter(x=>x.state==='candidate'),jobs=waiting.filter(x=>!x.sheet&&x.job).map(x=>x.job),sheet=waiting.find(x=>x.sheet);
    if(jobs.length)return h(GenDecide,{label,id,busy:jobs.some(j=>gen.adopting[j.jobId]),onNo:()=>run(()=>Promise.all(jobs.map(j=>gen.reject(j)))),onYes:()=>acceptAll(jobs)});
    return sheet?h(IconButton,{icon:'eye',label:(globalThis.__dshTavernT?.("assetPackFigureUi.ebd6c6e2") ?? "查看八个头像"),className:'ap-icon-button ap-gw-round ap-gw-sheet',onClick:()=>gen.openSheet(sheet.sheet)}):null;
  }
  // 「生成缺少的差分」 of one outfit: per 差分 with nothing in flight or waiting, a missing still 立绘 (no 回退) with its 头像 as
  // the follow-up, or the missing 头像 of a 差分 whose 立绘 is there — each with its default description; it never replaces a
  // picture. `waiting`: the candidates of the outfit (「全部采用」); `progress`: the running batch when it is this outfit's.
  function genOutfitPlan(gen,packId,figure,outfit,manifest,rows) {
    const at=(kind,emotionId)=>({packId,figureId:figure.id,outfitKey:outfit.key,kind,emotionId}),hasSprite=id=>emotionMapped('sprite',outfit,manifest,id);
    const avatar=id=>!!outfit.avatars?.[outfitImageId(outfit,id)],takes=id=>spriteSlotTakesStill(outfit,manifest,id),idle=x=>x.state==='idle'||x.state==='failed';
    const cells=rows.map(r=>[r,genCell(gen,at('sprite',r.id)),genCell(gen,at('avatar',r.id))]);
    const waiting=cells.flatMap(([,s,a])=>[s,a]).filter(x=>x.state==='candidate'&&!x.sheet&&x.job).map(x=>x.job),waitingCells=cells.filter(([,s,a])=>[s,a].some(x=>x.state==='candidate'&&!x.sheet)).length;
    const todo=cells.filter(([r,s,a])=>idle(s)&&idle(a)&&(!hasSprite(r.id)&&takes(r.id)&&!outfit.fallbackEmotions?.includes(r.id)||hasSprite(r.id)&&!avatar(r.id))).map(([r])=>r);
    const items=todo.map(r=>hasSprite(r.id)?{target:at('avatar',r.id),input:{userPrompt:genPromptFor(outfit,'avatar',r)}}:
      {target:at('sprite',r.id),input:{userPrompt:genPromptFor(outfit,'sprite',r),...(avatar(r.id)?{}:{followUp:[{kind:'avatar',emotionId:r.id,userPrompt:genPromptFor(outfit,'avatar',r)}]})}});
    const progress=gen.progress,ours=!!progress&&progress.keys.some(k=>{const p=k.split('/');return p[1]===figure.id&&p[2]===outfit.key;});
    return {todo,items,waiting,waitingCells,progress:ours?progress:null,drawsSprite:items.some(x=>x.target.kind==='sprite')};
  }
  // The outfit heading's one tool (UI standard §三.33): the batch's n/m ■, ✓ⁿ 全部采用, or ✦ⁿ 生成缺少的差分. Without any 设定
  // a batch that draws a 立绘 does not start: `onGate` says why where it was clicked. `hideFill`: 生图's blank outfit starts
  // from one tile instead.
  function GenOutfitTool({gen,plan,basis,accepting,onAcceptAll,onGate,onStart,hideFill=false}) {
    const badge=(icon,label,n,onClick,name)=>h('span',{className:'ap-gw-badged'},h(IconButton,{icon,label,className:'ap-icon-button ap-gw-accent','data-gen-tool':name,disabled:accepting,onClick}),h('span',{className:'ap-gw-badge','aria-hidden':true},n));
    const fill=()=>{if(plan.drawsSprite&&!basis){onGate(GEN_REASONS.basis);return;}onGate('');onStart(gen.batch(plan.items));};
    return plan.progress?h('span',{className:'ap-gw-progress',role:'status','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.c0480106", { p0: plan.progress.done, p1: plan.progress.total }) : ('正在生成 '+plan.progress.done+'/'+plan.progress.total))},h(Spinner,{delay:0}),h('span',null,plan.progress.done+'/'+plan.progress.total),h(IconButton,{icon:'stop',label:(globalThis.__dshTavernT?.("common.a17f70a8") ?? "停止"),onClick:()=>gen.stop()})):
      plan.waitingCells>1?badge('check',(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.43703d35", { p0: plan.waitingCells }) : ('全部采用（'+plan.waitingCells+'）')),plan.waitingCells,()=>onAcceptAll(plan.waiting),'accept-all'):
      plan.todo.length&&!hideFill?badge('spark',(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.37ac6ca6", { p0: plan.todo.length }) : ('生成缺少的 '+plan.todo.length+' 个差分')),plan.todo.length,fill,'fill'):null;
  }
  // 设定块 slot: 人物设定图 or 服装设定图, a 3:2 picture. Empty: dashed, ⤒ 上传 and ✦ 生成 (raised on hover / focus, always on
  // touch); filled: a click opens the large view, a right click / tap its menu (查看大图 / 下载 / 重画… / 上传图片 / 删除); a
  // request: the ring, or the new picture (a click opens it large) with its ⚠ and the ✕｜✓ pill beside it.
  // The default outfit's slot shows an older figure's identity board while that outfit has no 设定图 of its own
  // (figureBaseSettei on the host: it is still the base); uploading or drawing one replaces it.
  const genOutfitBoard=c=>{const legacy=!c.outfit.settei&&c.outfit.key===c.baseKey&&c.figure.identitySettei?.board||null;return {hash:c.outfit.settei||legacy,legacy:!!legacy};};
  function GenSetteiSlot({c,level}) {
    const {gen,binding,packId,figure,outfit}=c,fig=false,name=(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图"),board=genOutfitBoard(c);
    const target={packId,figureId:figure.id,outfitKey:outfit.key,kind:'settei'},cell=genCell(gen,target);
    const hash=board.hash||null,file=React.useRef(null),look=()=>c.view('settei',level);
    const upload=f=>c.run(()=>c.settei.upload(figure.id,outfit.key,f));
    const input=genFileInput(file,(globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.091bdf2f", { p0: name }) : ('上传'+name)),upload),base={className:'ap-gw-slot','data-gen-slot':target.kind};
    if(cell.state==='candidate')return h('div',{...base,'data-state':'candidate'},
      h('button',{type:'button',className:'ap-gw-slot-hit','data-view':true,'aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.13a73154", { p0: name }) : ('查看新'+name)),title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.13a73154", { p0: name }) : ('查看新'+name)),onClick:look},
        h('span',{className:'ap-gw-slot-art','data-checker':true},h(CandidateArt,{gen,jobId:cell.job.jobId}))),
      h(GenWarn,{cell}),
      h(GenDecide,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.c1100fc7", { p0: name }) : ('新'+name)),id:level,onNo:()=>c.run(()=>gen.reject(cell.job)),onYes:()=>c.accept(cell.job)}));
    if(cell.state==='running'||cell.state==='queued')return h('div',{...base,'data-state':'running'},
      h('span',{className:'ap-gw-slot-art'},hash&&h('span',{className:'ap-gw-dim'},h(Thumb,{binding,packId,hash,label:name})),h(GenFaceMarks,{cell})));
    if(!hash)return h('div',{...base,'data-state':cell.state==='failed'?'failed':'empty',role:'group','aria-label':name},
      h('span',{className:'ap-gw-slot-art ap-gw-slot-empty'},
        h('span',{className:'ap-gw-slot-tools'},h(IconButton,{icon:'upload',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.091bdf2f", { p0: name }) : ('上传'+name)),className:'ap-icon-button ap-gw-round',onClick:()=>file.current?.click?.()}),
          h(IconButton,{icon:'spark',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.4613cc64", { p0: name }) : ('生成'+name+'…')),className:'ap-icon-button ap-gw-round',onClick:()=>c.open(target,{mode:'gen'})})),genFlag(cell)),input);
    const remove=()=>askDelete(c.ask,'asset-settei',{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.744d53a7", { p0: name }) : ('删除'+name+'？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.95d1dd2f", { p0: outfit.label }) : ('「'+outfit.label+'」的立绘和头像不受影响。')),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},
      ()=>board.legacy?c.identityBoard.remove(figure.id):c.settei.remove(figure.id,outfit.key),c.onError);
    return h('div',{...base,'data-state':'filled'},
      h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: name }) : (name+' 操作')),className:'ap-face-menu-anchor',float:true,fit:true,limit:420,
        trigger:({toggle,open})=>h('button',{type:'button',className:'ap-gw-slot-hit','data-view':true,'aria-label':name,title:name,...cellMenuTrigger({open,toggle,onPrimary:look})},
          h('span',{className:'ap-gw-slot-art','data-checker':true},h(Thumb,{key:hash,binding,packId,hash,label:name}),genFlag(cell))),
        content:close=>{const go=fn=>()=>{close();fn();};return h('div',{className:'ap-cell-menu',onKeyDown:genMenuKeys},
          genItem('eye',(globalThis.__dshTavernT?.("common.c09b5207") ?? "查看大图"),go(look)),
          genItem('export',(globalThis.__dshTavernT?.("common.2b9d0131") ?? "下载"),go(()=>c.run(()=>downloadPackMedia(binding,c.pack,hash,figure.name+'-'+(fig?'':outfit.label+'-')+name)))),
          genItem('reset',(globalThis.__dshTavernT?.("assetPackFigureUi.867d9168") ?? "重画…"),go(()=>c.open(target,{mode:board.legacy?'gen':'redraw'}))),
          genItem('upload',(globalThis.__dshTavernT?.("assetPackEntryUi.59b308c8") ?? "上传图片"),go(()=>file.current?.click?.())),(board.legacy?c.identityBoard.remove:c.settei.remove)&&genItem('remove',(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),go(remove),{danger:true}));}}),
      input);
  }
  // 人物 / 「服装」: the slot beside one inline line (R23: reads as text, ✎ on hover, Enter / leaving saves).
  // The selected outfit's 设定: its 服装设定图 (the default outfit's is the figure's base: other outfits and scene pictures
  // take the person from it) beside the text it is drawn from — the 配图 人物库 record's fields, nothing stored twice.
  // Beside the slot, two summary lines — 人物 and 衣服 — of the record; a click on either opens every
  // field in place (GenLookFields), 「收起」 folds them back. Without a record GenLookFields says why at once.
  const GEN_LOOK_PERSON=[['face',(globalThis.__dshTavernT?.("stageAssetPackGenUi.aeeac427") ?? "五官")],['bodySFW',(globalThis.__dshTavernT?.("stageAssetPackGenUi.1e63c67a") ?? "上身")],['lowerSFW',(globalThis.__dshTavernT?.("stageAssetPackGenUi.0cc7be0f") ?? "下身")]],GEN_LOOK_WEAR=[['upper',(globalThis.__dshTavernT?.("assetPackFigureUi.0a357685") ?? "上衣")],['lower',(globalThis.__dshTavernT?.("assetPackFigureUi.84a3ea04") ?? "下装")],['shoes',(globalThis.__dshTavernT?.("assetPackFigureUi.8e486741") ?? "鞋袜")],['accessory',(globalThis.__dshTavernT?.("assetPackFigureUi.004efa60") ?? "配饰")],['full',(globalThis.__dshTavernT?.("assetPackFigureUi.f0e2bbba") ?? "整体")]];
  function GenSettei({c}) {
    const [open,setOpen]=React.useState(false),record=c.look.record;
    const base=c.outfit.key===c.baseKey,said=(record?.outfits||[]).find(o=>o.id===c.outfit.key);
    const clothed=GEN_LOOK_WEAR.some(([k])=>genSaid(said?.[k]));
    const sum=(keys,from)=>keys.filter(([k])=>genSaid(from?.[k])).map(([k,label])=>[label,String(from[k]).trim()]);
    const line=(name,parts,empty)=>h('button',{type:'button',className:'ap-gw-sum-line','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.99341213", { p0: name }) : ('编辑'+name)),onClick:()=>setOpen(true)},
      h('span',{className:'ap-gw-sum-key'},name),
      h('span',{className:'ap-gw-sum-text','data-empty':parts.length?undefined:true},parts.length?parts.map(([k,v],i)=>h(React.Fragment,{key:k},i>0&&h('i',null,'；'),h('i',null,k+' '),v)):empty),
      h(Glyph,{name:'edit'}));
    const text=record&&!open?h('div',{className:'ap-gw-sum'},
        line((globalThis.__dshTavernT?.("common.b755b683") ?? "人物"),sum(GEN_LOOK_PERSON,record.traits),(globalThis.__dshTavernT?.("stageAssetPackGenUi.343bec79") ?? "还没写")),
        line((globalThis.__dshTavernT?.("stageAssetPackGenUi.2e34963b") ?? "衣服"),sum(GEN_LOOK_WEAR,said),clothed||c.outfit.settei?(globalThis.__dshTavernT?.("stageAssetPackGenUi.343bec79") ?? "还没写"):(globalThis.__dshTavernT?.("stageAssetPackGenUi.8c0a4b80") ?? "还没写：生成时衣服由模型自己想"))):
      h(React.Fragment,null,h(GenLookFields,{c}),record&&h(Button,{className:'ap-inline-link ap-gw-sum-fold',onClick:()=>setOpen(false)},h(Glyph,{name:'chevDown'}),(globalThis.__dshTavernT?.("common.5d581564") ?? "收起")));
    return h('div',{className:'ap-gw-settei is-look','data-open':open||!record||undefined,role:'group','aria-label':(globalThis.__dshTavernT?.("stageAssetPackGenUi.dce76505") ?? "服装设定")},
      h('div',{className:'ap-gw-slot-col'},h(GenSetteiSlot,{c,level:'outfit'}),
        h('span',{className:'ap-gw-slot-note'},(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图"),h(Help,{text:base?GEN_HELP.base:GEN_HELP.look,label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.9541fd53") ?? "服装设定图 说明")}))),
      h('div',{className:'ap-gw-look-col'},text));
  }
  // 服装: chips of picture and name; at most three rows until 「展开」 (the picked outfit always stays in
  // view), the dashed ＋ after them. The rows are counted on the laid-out chips, again whenever the width changes.
  function GenOutfitChips({c,onOutfit,onAdd}) {
    const {binding,pack,figure,outfit}=c,[all,setAll]=React.useState(false),box=React.useRef(null),n=figure.outfits.length;
    const sel=figure.outfits.findIndex(o=>o.key===outfit.key);
    React.useLayoutEffect(()=>{
      const el=box.current;if(!el)return undefined;
      const fit=()=>{
        const items=[...el.children],chips=items.slice(0,n),tail=items.slice(n),more=tail[tail.length-1];
        for(const x of items)x.hidden=false;
        const rows=[...new Set(items.slice(0,-1).map(x=>x.offsetTop))].sort((a,b)=>a-b);
        if(rows.length<=3){more.hidden=true;return;}
        if(all)return;
        const limit=rows[2],over=x=>x.offsetTop>limit;
        let k=chips.findIndex(over);if(k<0)k=n;
        for(let i=k;i<n;i++)chips[i].hidden=true;
        if(sel>=k)chips[sel].hidden=false;
        while(k>0&&(tail.some(over)||sel>=0&&over(chips[sel]))){k--;if(k!==sel)chips[k].hidden=true;}
      };
      fit();
      const watch=typeof ResizeObserver==='function'?new ResizeObserver(fit):null;watch?.observe(el);
      return()=>watch?.disconnect();
    },[n,all,sel,figure.outfits.map(o=>o.label).join('\n')]);
    return h('div',{className:'ap-gw-outfits',role:'list',ref:box},
      figure.outfits.map(o=>h('div',{key:o.key,role:'listitem',className:'ap-gw-outfit-cell'},
        // A click picks the outfit; a click on the picked one opens its picture large.
        h('button',{type:'button',className:'ap-gw-outfit','aria-pressed':o.key===outfit.key,'data-view':o.key===outfit.key&&!!genOutfitPicture(pack,figure,o)||undefined,title:o.label,onClick:()=>{if(o.key!==outfit.key)onOutfit(o.key);else if(genOutfitPicture(pack,figure,o))c.view('outfits',o.key);}},
          h('span',{className:'ap-gen-outfit-art','data-kind':genOutfitKind(pack,o)},genOutfitArt(binding,pack,figure,o)),
          h('span',{className:'ap-gw-outfit-name'},o.key===c.baseKey&&h('span',{className:'ap-gw-star',title:(globalThis.__dshTavernT?.("stageAssetPackGenUi.543a4667") ?? "默认服装")},h(Glyph,{name:'star'})),h('span',null,o.label))))),
      h('div',{role:'listitem',className:'ap-gw-outfit-addcell'},h(CatAddTile,{label:(globalThis.__dshTavernT?.("assetPackFigureUi.f0ec85b3") ?? "添加服装"),className:'ap-gw-outfit-add',onClick:onAdd})),
      h('div',{role:'listitem',className:'ap-gw-outfit-morecell'},h('button',{type:'button',className:'ap-gw-outfit-more','aria-expanded':all,onClick:()=>setAll(v=>!v)},all?(globalThis.__dshTavernT?.("common.5d581564") ?? "收起"):(globalThis.__dshTavernT?.("common.b0e24833") ?? "展开"),h(Glyph,{name:'chevDown'}))));
  }
  // ↩ 使用回退 (owner U3) in a missing tile's corner: which 差分 stands in while it has none (setFigureEmotionFallback).
  function GenFallback({c,row,use}) {
    const pick=(close,v)=>()=>{close();if(v!==use)c.run(()=>c.setFallback(c.outfit.key,row.id,!!v,v&&v!==c.outfit.defaultEmotion?v:undefined));};
    const name=id=>c.rows.find(r=>r.id===id)?.label||'';
    // The corner holds the anchor (a floating menu copies its anchor's class, so the hide-until-hover rule stays outside).
    return h('span',{className:'ap-gw-fallback'},h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.38498b93", { p0: row.label }) : ('「'+row.label+'」使用回退')),className:'ap-gw-fallback-pop',float:true,limit:300,
      trigger:({toggle,open})=>h(IconButton,{icon:'fallback',label:use?(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.6baf721b", { p0: name(use) }) : ('使用回退：'+name(use))):(globalThis.__dshTavernT?.("stageAssetPackGenUi.151c9082") ?? "使用回退…"),className:'ap-icon-button ap-gw-round ap-gw-fallback-btn','aria-pressed':!!use,'aria-haspopup':'menu','aria-expanded':open,onClick:toggle}),
      content:close=>h('div',{className:'ap-gen-emotion-menu',onKeyDown:genMenuKeys},
        h('div',{className:'ap-gw-menu-head','aria-hidden':true},h(Glyph,{name:'fallback'}),h('b',null,(globalThis.__dshTavernT?.("stageAssetPackGenUi.42f5cee8") ?? "使用回退"))),
        [{id:''},...c.rows.filter(r=>r.id!==row.id)].map(r=>h('button',{key:r.id||'none',type:'button',role:'menuitemradio','aria-checked':use===r.id,className:'ap-menu-item',onClick:pick(close,r.id)},
          h('span',null,r.id?r.label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.94384413") ?? "不回退")),use===r.id&&h(Glyph,{name:'check'}))))}));
  }
  const GenCoach=({text,onClose})=>h('span',{className:'ap-gw-coach',role:'note'},h(Glyph,{name:'spark'}),h('span',null,text),h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("common.cb63c62e") ?? "知道了"),className:'ap-icon-button ap-gw-coach-x',onClick:onClose}));
  // One 差分 tile of the wall (owner 11-28). A click / tap picks it: the preview card plays it (a Live2D outfit its
  // expression, a 立绘 its picture) and the tile shows as picked; on touch (no card on the phone) a tap opens it large. Everything else is the tile's menu — right click, a long
  // press on touch, Shift+F10 / the menu key — opened where it was asked for (useContextMenu: at the pointer, beside the
  // tile from the keyboard, flipped at the window's edges), as wide as its items. A waiting picture still opens large on a
  // click (it is decided there); a missing tile's ✦ generates.
  function GenWallCard({c,row,coach}) {
    const {gen,binding,packId,outfit}=c,id=row.id,isDefault=id===outfit.defaultEmotion,selected=c.selected===id;
    const sCell=genCell(gen,c.at('sprite',id)),aCell=genCell(gen,c.at('avatar',id)),busyState=s=>['running','queued','candidate'].includes(s.state);
    const live=busyState(sCell)?sCell:busyState(aCell)?aCell:null,failed=sCell.state==='failed'?sCell:aCell.state==='failed'?aCell:null;
    const spriteHash=c.sprite(id),avatarHash=c.avatar(id),hasSprite=c.hasSprite(id);
    const named=tail=>h('span',{className:'ap-gw-name'},isDefault&&h('span',{className:'ap-gw-star',title:(globalThis.__dshTavernT?.("stageAssetPackGenUi.e769de5f") ?? "默认差分")},h(Glyph,{name:'star'})),h('span',{className:'ap-gw-label'},row.label),tail),nameRow=named(null);
    const base={role:'listitem',className:'ap-gw-card','data-emotion':id},look=()=>c.view('wall',id);
    // A new picture: a click opens it large (to compare and decide there); its ⚠ and the ✕｜✓ pill sit under it, off the picture.
    if(live?.state==='candidate')return h('div',{...base,'data-state':'candidate'},
        h('button',{type:'button',className:'ap-gw-hit','data-view':true,'aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.f58d7660", { p0: row.label }) : ('查看「'+row.label+'」新图')),title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.f58d7660", { p0: row.label }) : ('查看「'+row.label+'」新图')),onClick:look},
          h('span',{className:'ap-gw-art','data-checker':true},h('span',{className:'ap-gw-face-art'},h(CandidateArt,{gen,jobId:live.job.jobId,emotionId:live.sheet?id:null})))),
        named(h(GenWarn,{cell:live})),
        h(GenTileDecide,{gen,cells:[sCell,aCell],label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.358d3d56", { p0: row.label }) : ('「'+row.label+'」新图')),id,run:c.run,acceptAll:c.acceptAll}));
    if(live)return h('div',{...base,'data-state':live.state,title:live.after?(globalThis.__dshTavernT?.("assetPackFigureUi.c73ca72e") ?? "采用前一张图后开始"):undefined},
      h('span',{className:'ap-gw-art'+(hasSprite||avatarHash?'':' ap-gw-missing')},spriteHash||avatarHash?h('span',{className:'ap-gw-face-art ap-gw-dim'},h(Thumb,{binding,packId,hash:spriteHash||avatarHash,label:row.label})):null,h(GenFaceMarks,{cell:live})),nameRow);
    if(!hasSprite&&!avatarHash){
      const use=standInValue(outfit,id),standArt=use&&(c.sprite(use)||c.avatar(use));
      return h('div',{...base,'data-state':'missing','data-first':coach?true:undefined},
        h('button',{type:'button',className:'ap-gw-hit ap-gw-ghost','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.5120021e", { p0: row.label }) : ('生成「'+row.label+'」…')),title:failed?genFailTitle(failed):(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.5120021e", { p0: row.label }) : ('生成「'+row.label+'」…')),onClick:()=>c.open(c.at('sprite',id),{mode:'gen',out:'both'})},
          h('span',{className:'ap-gw-art ap-gw-missing'},standArt&&h('span',{className:'ap-gw-face-art ap-gw-stand'},h(Thumb,{binding,packId,hash:standArt,label:row.label})),
            h('span',{className:'ap-gw-ghost-mark'},h(Glyph,{name:'spark'})),failed&&genFlag(failed)),nameRow),
        !c.blank&&!isDefault&&c.setFallback&&h(GenFallback,{c,row,use}),coach);}
    const art=spriteHash?h(Thumb,{binding,packId,hash:spriteHash,label:row.label}):hasSprite&&c.bust(id)?h(BustArt,{binding,packId,bust:c.bust(id),figure:c.figure,frame:CAST_FACE}):h(Thumb,{binding,packId,hash:avatarHash,label:row.label});
    // 下载: the tile's own picture file — its still 立绘, or the 头像 of a 差分 without one (a model / parts 立绘 has no single file).
    const fileHash=spriteHash||(!hasSprite&&avatarHash),fileName=c.figure.name+'-'+outfit.label+'-'+row.label+(spriteHash?(globalThis.__dshTavernT?.("assetPackFigureUi.3ba83ed2") ?? "立绘"):(globalThis.__dshTavernT?.("assetPackFigureUi.4ceeeb31") ?? "头像"));
    const remove=()=>askDelete(c.ask,'asset-figure-image',{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8e62576c", { p0: row.label }) : ('删除「'+row.label+'」？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.164e7727", { p0: outfit.label, p1: row.label }) : ('「'+outfit.label+'」里「'+row.label+'」的立绘和头像会被删除；差分本身和其他服装不受影响。')),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},
      async()=>{if(hasSprite)await c.removeFigureImage(c.figure.id,outfit.key,id,'sprite');if(avatarHash)await c.removeFigureImage(c.figure.id,outfit.key,id,'avatar');},c.onError);
    // A click opens the picture large; a right click / tap opens the menu (a model 立绘 with no 头像 has no picture: menu only).
    const viewable=!!(spriteHash||avatarHash);
    return h('div',{...base,'data-state':'filled'},
      h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: row.label }) : (row.label+' 操作')),className:'ap-face-menu-anchor',float:true,fit:true,limit:460,
        trigger:({toggle,open})=>h('button',{type:'button',className:'ap-gw-hit','data-view':viewable||undefined,'aria-label':row.label,title:failed?genFailTitle(failed):undefined,...cellMenuTrigger({open,toggle,onMenu:()=>c.onPick?.(id),onPrimary:viewable?()=>{c.onPick?.(id);look();}:null})},
          h('span',{className:'ap-gw-art'},h('span',{className:'ap-gw-face-art','data-kind':spriteHash||hasSprite?'sprite':'avatar'},art),
            hasSprite&&h('span',{className:'ap-gw-face','data-empty':!avatarHash||undefined,title:avatarHash?undefined:(globalThis.__dshTavernT?.("stageAssetPackGenUi.a23a30cd") ?? "没有头像")},avatarHash?h(Thumb,{binding,packId,hash:avatarHash,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackSetupUi.2e5cd573", { p0: row.label }) : (row.label+'头像'))}):h(Glyph,{name:'plus'})),
            failed&&genFlag(failed)),nameRow),
        content:close=>{const go=fn=>()=>{close();fn();};return h('div',{className:'ap-cell-menu',onKeyDown:genMenuKeys},
          viewable&&genItem('eye',(globalThis.__dshTavernT?.("common.c09b5207") ?? "查看大图"),go(look)),
          fileHash&&genItem('export',(globalThis.__dshTavernT?.("common.2b9d0131") ?? "下载"),go(()=>c.run(()=>downloadPackMedia(binding,c.pack,fileHash,fileName)))),
          genItem('reset',(globalThis.__dshTavernT?.("common.2e190570") ?? "重新生成"),go(()=>c.open(c.at(hasSprite&&c.takes(id)?'sprite':'avatar',id),{mode:'redraw',out:hasSprite&&c.takes(id)?'sprite':'avatar'}))),
          !isDefault&&genItem('star',(globalThis.__dshTavernT?.("common.536a009a") ?? "设为默认"),go(()=>c.writeOutfit(o=>({...o,defaultEmotion:id})))),
          c.cropAvatar&&c.ownStill(id)&&genItem('crop',(globalThis.__dshTavernT?.("stageAssetPackGenUi.setAvatar") ?? "设为头像"),go(()=>c.cropAvatar(id))),
          c.uploadAvatar&&genItem('upload',(globalThis.__dshTavernT?.("stageAssetPackGenUi.uploadAvatar") ?? "上传头像"),go(()=>c.uploadAvatar(id))),
          c.uploadSprite&&c.takes(id)&&genItem('upload',(globalThis.__dshTavernT?.("assetPackEntryUi.59b308c8") ?? "上传图片"),go(()=>c.uploadSprite(id))),
          c.removeFigureImage&&genItem('remove',(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),go(remove),{danger:true}));}}));
  }
  // ←→↑↓ between the wall's tiles (by where they sit, so rows of any width): focus moves and the tile is picked.
  const genWallKeys=c=>e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
    const hits=[...e.currentTarget.querySelectorAll('[data-wall-hit]')],at=hits.indexOf(document.activeElement);if(at<0)return;
    const box=n=>n.getBoundingClientRect(),here=box(hits[at]);let next=null;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')next=hits[at+(e.key==='ArrowLeft'?-1:1)];
    else{const down=e.key==='ArrowDown',rows=hits.filter(n=>down?box(n).top>here.top+4:box(n).top<here.top-4);
      const lineTop=rows.length?(down?Math.min(...rows.map(n=>box(n).top)):Math.max(...rows.map(n=>box(n).top))):null;
      const line=rows.filter(n=>Math.abs(box(n).top-lineTop)<4);next=line.sort((a,b)=>Math.abs(box(a).left-here.left)-Math.abs(box(b).left-here.left))[0]||null;}
    e.preventDefault();if(!next)return;next.focus();c.onPick?.(next.dataset.wallHit);
  };
  // 查看大图 on the 生图 page (UI standard §三.37): every picture on it opens the one viewer, in three groups that ←→ (‹ ›,
  // a swipe on touch) step through — the two 设定图, the outfit tiles, the 差分 wall. A waiting picture is decided there
  // (不要 / 采用, the same as its tile's pill) and compared with the picture it would replace (the toggle keeps the zoom).
  // An item: {key, label, hash} for a picture of the pack; a waiting one has {job, slice?, current?, jobs, accept} instead
  // (slice: the 差分 of an eight-face sheet, decided in the sheet's own view); `level`: a 设定图 (上传替换, 改图…, 重画…).
  function genOutfitPicture(pack,figure,outfit) {
    const o=figureOutfitView(figure,outfit),manifest=o?.sprite&&pack.sprites?.[o.sprite.manifestKey],id=genDefaultId(figure,o);
    return o&&(genOwnSprite(o,manifest,id)||o.avatars?.[outfitImageId(o,id)]||o.settei)||null;
  }
  function genViewGroups(c) {
    const {gen,packId,figure,outfit,pack}=c;
    const settei=level=>{
      const name=(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图"),hash=genOutfitBoard(c).hash||null;
      const cell=genCell(gen,{packId,figureId:figure.id,outfitKey:outfit.key,kind:'settei'});
      if(cell.state==='candidate')return {key:level,level,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.c1100fc7", { p0: name }) : ('新'+name)),job:cell.job,current:hash,jobs:[cell.job],accept:()=>c.accept(cell.job)};
      return hash?{key:level,level,label:name,hash}:null;
    };
    const wall=row=>{
      const s=genCell(gen,c.at('sprite',row.id)),a=genCell(gen,c.at('avatar',row.id)),live=s.state==='candidate'?s:a.state==='candidate'?a:null;
      if(live){const jobs=[s,a].filter(x=>x.state==='candidate'&&!x.sheet&&x.job).map(x=>x.job);
        return {key:row.id,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("stageAssetPackGenUi.358d3d56", { p0: row.label }) : ('「'+row.label+'」新图')),job:live.job,slice:live.sheet?row.id:null,sheet:live.sheet,current:(live===s?c.sprite(row.id):c.avatar(row.id))||null,jobs,accept:()=>c.acceptAll(jobs)};}
      const hash=c.sprite(row.id)||c.avatar(row.id);
      return hash?{key:row.id,label:row.label,hash}:null;
    };
    return {settei:[outfit&&settei('outfit')].filter(Boolean),
      outfits:figure.outfits.map(o=>{const hash=genOutfitPicture(pack,figure,o);return hash?{key:o.key,label:o.label,hash,outfit:true}:null;}).filter(Boolean),
      wall:outfit?c.rows.map(wall).filter(Boolean):[]};
  }
  function GenViewer({c,viewing,setViewing}) {
    const {gen,binding,packId,figure,outfit}=c,items=genViewGroups(c)[viewing.group]||[],found=items.findIndex(x=>x.key===viewing.key);
    const [busy,setBusy]=React.useState(false),file=React.useRef(null),lastAt=React.useRef(0);
    if(found>=0)lastAt.current=found;
    // A picture that left its group (不要 on a slot with nothing behind it): its neighbour takes its place; none left closes.
    const at=found>=0?found:Math.min(lastAt.current,items.length-1),item=items[at]||null;
    const url=useCandidateUrl(gen,item?.job?.jobId,item?.slice);
    React.useEffect(()=>{
      if(!item||gen.sheet||gen.dialog)setViewing(null);
      else if(found<0)setViewing(v=>v&&{...v,key:item.key,compare:false});
    },[item?.key,found,!!gen.sheet,!!gen.dialog]);
    if(!item||gen.sheet||gen.dialog)return null;
    const close=()=>setViewing(null),step=d=>{const next=items[at+d];if(next)setViewing({group:viewing.group,key:next.key,compare:false});};
    const comparing=!!(viewing.compare&&item.job&&item.current),decided=item.jobs?.length>0;
    const decide=fn=>()=>{if(busy)return;setBusy(true);Promise.resolve().then(fn).finally(()=>setBusy(false));};
    const fig=false,name=(globalThis.__dshTavernT?.("stageAssetPackGenUi.a7a26f3c") ?? "服装设定图");
    const target=item.level&&{packId,figureId:figure.id,outfitKey:outfit.key,kind:'settei'};
    const again=mode=>()=>{close();c.open(target,{mode});};
    const actions=[
      items.length>1&&{key:'prev',icon:'back',label:(globalThis.__dshTavernT?.("common.b9f734ae") ?? "上一张"),disabled:at===0,onClick:()=>step(-1)},
      items.length>1&&{key:'next',icon:'chevRight',label:(globalThis.__dshTavernT?.("common.9a3dc99d") ?? "下一张"),disabled:at===items.length-1,onClick:()=>step(1)},
      item.job&&item.current&&{key:'compare',icon:'swap',label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.ad07d53f") ?? "对比现在这张"),pressed:comparing,onClick:()=>setViewing(v=>({...v,compare:!v.compare}))},
      item.sheet&&{key:'sheet',icon:'eye',label:(globalThis.__dshTavernT?.("assetPackFigureUi.ebd6c6e2") ?? "查看八个头像"),onClick:()=>{close();gen.openSheet(item.sheet);}},
      decided&&{key:'no',icon:'remove',label:(globalThis.__dshTavernT?.("assetPackFigureUi.adbe2468") ?? "不要"),disabled:busy,onClick:decide(()=>c.run(()=>Promise.all(item.jobs.map(j=>gen.reject(j)))))},
      decided&&{key:'yes',icon:'check',label:(globalThis.__dshTavernT?.("assetPackFigureUi.36545691") ?? "采用"),busy,onClick:decide(item.accept)},
      item.level&&item.hash&&{key:'upload',icon:'upload',label:(globalThis.__dshTavernT?.("stageAssetPackGenUi.254eba9b") ?? "上传替换"),onClick:()=>file.current?.click?.()},
      item.level==='outfit'&&item.hash&&{key:'edit',icon:'edit',label:(globalThis.__dshTavernT?.("assetPackFigureUi.c4447996") ?? "改图…"),onClick:again('edit')},
      item.level==='outfit'&&item.hash&&{key:'redraw',icon:'reset',label:(globalThis.__dshTavernT?.("assetPackFigureUi.867d9168") ?? "重画…"),onClick:again('redraw')}];
    const onKeyDown=e=>{if(e.altKey||e.ctrlKey||e.metaKey||!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();step(e.key==='ArrowLeft'?-1:1);};
    const label=[figure.name,viewing.group!=='outfits'&&!fig&&outfit?.label,item.label,comparing&&(globalThis.__dshTavernT?.("stageAssetPackGenUi.0cc4431b") ?? "现在这张")].filter(Boolean).join(' · ');
    const upload=f=>c.run(()=>c.settei.upload(figure.id,outfit.key,f));
    return h(React.Fragment,null,
      h(PackImageView,{binding,packId,hash:comparing?item.current:item.job?null:item.hash,src:comparing||!item.job?undefined:url,label,actions,onClose:close,onKeyDown,
        viewKey:viewing.group+'/'+item.key,onSwipe:step}),
      item.level&&genFileInput(file,(globalThis.__dshTavernT ? globalThis.__dshTavernT("imageSettingsFields.091bdf2f", { p0: name }) : ('上传'+name)),upload));
  }
  function FigureGenTab({binding,pack,figure,outfit,onOutfit,onPick,selected,write,writeOutfit,gen,settei,identityBoard,uploadSprite,cropAvatar,uploadAvatar,removeFigureImage,setFallback}) {
    const packId=pack.manifest.id,[confirm,setConfirm]=React.useState(null),[error,setError]=React.useState(''),[accepting,setAccepting]=React.useState(false),[coach,setCoach]=React.useState(()=>!genCoachSeen()),[note,setNote]=useGenNote();
    const [viewing,setViewing]=React.useState(null);
    React.useEffect(()=>{gen.open();},[]);
    React.useEffect(()=>{setNote('');},[outfit?.key]);
    const run=fn=>{setError('');return Promise.resolve().then(fn).catch(e=>setError(errorText(e)));};
    // 采用: a slot that changed meanwhile goes to the large view, which asks before replacing it.
    const accept=job=>run(()=>gen.accept(job).catch(e=>{if(e?.code==='TARGET_CHANGED'){gen.openSheet(job.target);return;}throw e;}));
    const endCoach=()=>{if(coach){genCoachDone();setCoach(false);}};
    const open=(target,extra={})=>{endCoach();gen.openDialog(target,{...extra,onOutfit});};
    const manifest=outfit?.sprite&&pack.sprites?.[outfit.sprite.manifestKey],rows=outfit?outfitEmotionRows(figure,outfit,manifest):[],look=useFigureLook(binding,packId,figure.id);
    const view=(group,key)=>{endCoach();setViewing({group,key,compare:false});};
    const c={gen,binding,pack,packId,figure,outfit,rows,look,write,writeOutfit,settei,identityBoard,uploadSprite,cropAvatar,uploadAvatar,removeFigureImage,setFallback,onPick,selected,run,accept,open,view,ask:setConfirm,onError:setError,
      ownStill:id=>!!genOwnSprite(outfit,manifest,id),
      acceptAll:list=>{setAccepting(true);return gen.acceptAll(list).finally(()=>setAccepting(false));},
      at:(kind,emotionId)=>({packId,figureId:figure.id,outfitKey:outfit.key,kind,emotionId}),
      sprite:id=>genOwnSprite(outfit,manifest,id),avatar:id=>outfit?.avatars?.[outfitImageId(outfit,id)]||null,hasSprite:id=>!!outfit&&emotionMapped('sprite',outfit,manifest,id),
      takes:id=>spriteSlotTakesStill(outfit,manifest,id),bust:id=>outfit.sprite&&stateBust(outfit,emotionState(outfit,manifest,id))};
    c.blank=!!outfit&&rows.every(r=>!c.hasSprite(r.id)&&!c.avatar(r.id));
    // The default outfit (the first enabled one, the stage's) is the figure's base.
    c.baseKey=(figure.outfits.find(o=>o.enabled!==false)||figure.outfits[0])?.key;
    const head=(text,count,tools,className)=>h('h4',{className:'ap-gw-head'+(className?' '+className:'')},h('span',null,text),count!==undefined&&h('span',{className:'ap-gw-count'},count),tools&&h('span',{className:'ap-gw-tools'},tools));
    const problem=gen.problem&&!gen.sheet&&!gen.dialog&&h('p',{className:'ap-gen-problem',role:'alert'},h(Glyph,{name:'warning'}),h('span',null,gen.problem));
    const dialogs=confirm&&h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(null)});
    const viewer=viewing&&h(GenViewer,{c,viewing,setViewing});
    if(!outfit)return h('div',{className:'ap-gen-tab ap-gw'},problem,h(ErrorBox,{error}),h(EmptyState,{noun:(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装")}),dialogs,viewer);
    // 服装 folds like every section heading (R5; remembered per window, StageSection).
    const outfits=h(StageSection,{title:(globalThis.__dshTavernT?.("common.931a5af2") ?? "服装"),meta:figure.outfits.length,level:2,foldKey:'figure-gen-outfits',className:'ap-gw-sec ap-gw-outfit-sec'},
      h(GenOutfitChips,{c,onOutfit,onAdd:()=>open({packId,figureId:figure.id,outfitKey:outfit.key,kind:'settei'},{mode:'outfit'})}));
    // The heading's one tool, the same as 编辑's (GenOutfitTool). A blank outfit starts from one tile instead (the coach points there).
    const plan=genOutfitPlan(gen,packId,figure,outfit,manifest,rows),todo=plan.todo;
    const tool=h(GenOutfitTool,{gen,plan,basis:genBasis(figure,outfit,look),accepting,onAcceptAll:c.acceptAll,onGate:setNote,hideFill:c.blank,onStart:batch=>{endCoach();run(()=>batch);}});
    const mine=(gen.jobs||[]).some(j=>j.target.figureId===figure.id&&j.target.outfitKey===outfit.key&&genShown(j));
    const first=genDefaultId(figure,outfit),start=coach&&!mine?(c.blank?first:todo.find(r=>!c.hasSprite(r.id))?.id):null;
    const wall=h('section',{className:'ap-gw-sec ap-gw-outfit-block','aria-label':'「'+outfit.label+'」'},
      head('「'+outfit.label+'」',undefined,tool,'is-outfit'),note&&h(GenGateNote,{text:note}),
      h(GenSettei,{c}),
      head((globalThis.__dshTavernT?.("common.f611e26f") ?? "差分"),rows.length),
      gen.avatarNotices(figure,outfit),
      h('div',{className:'ap-gw-wall',role:'list','aria-label':(globalThis.__dshTavernT?.("common.f611e26f") ?? "差分"),onClickCapture:endCoach},rows.map(r=>h(GenWallCard,{key:r.id,c,row:r,
        coach:r.id===start?h(GenCoach,{text:c.blank?(globalThis.__dshTavernT?.("stageAssetPackGenUi.66ef7f6f") ?? "从这一格开始"):(globalThis.__dshTavernT?.("stageAssetPackGenUi.0fba6a6e") ?? "虚线格 = 缺图，点击生成"),onClose:endCoach}):null}))));
    // 画风 above 服装: what this figure's pictures paint in, from where (the pack window's menu; asset-pack-style-ui.js).
    return h('div',{className:'ap-gen-tab ap-gw'},problem,h(ErrorBox,{error}),h(GenStyleLine,{uses:['figure','sheet']}),outfits,wall,dialogs,viewer);
  }
