function createStageBackgrounds({layers,matrix:galMatrix,ease:galEase,clamp:galClamp01,transition:galBackgroundTransition,correction:galLayerCorrection,timeGrade:galTimeGrade,light}) {
let disposed=false;const scenes=new Set();
function create({PIXI,screen,container,generated,tune,loadTexture,warn:recordAssetWarning}) {
    if(disposed)throw new Error('Background owner disposed');
    let latest={},currentRegistry={},sequence=0;
    const describe=()=>latest,registryOf=()=>currentRegistry;
    const state={layers:[],bg:{target:null,pending:''},grade:{name:null,start:0,duration:0,current:null,version:0,light:null,ui:null},clock:0,destroyed:false,
        // 分层光照: the scene's light gliding from `from` to `to` (lease-scene.cjs leaseLightOf; null the picture as it is),
        // and each picture's relight maps by their urls (loaded once, kept while a layer shows them)
        light:{key:'',from:null,to:null,start:0,ms:0,current:null,moving:false,seen:false},maps:new Map(),mapsFading:false};
    const correctionOf=(grade,time)=>describe().packLayers?.backgroundGrade||galLayerCorrection(registryOf(),grade,time);
    // ---- backdrop
    function startLayer(url, texture, kind, grade, now) {
        const desc = describe();
        const previous = state.layers[state.layers.length - 1];
        const plan = galBackgroundTransition(kind, desc, previous);
        const time=url&&desc.background?desc.background.time||'':'';
        const layer=layers.create({PIXI,screen:screen,container:container,generated,tune,url,texture,plan,
            identity:desc.background?.identity,scene:desc.background?.scene,time,now,grade,version:registryOf().version,
            correction:correctionOf(grade,time)});
        layer.relightMaps=url?mapsOf(desc.background?.relight):null;
        state.layers.push(layer);
        // The figures' grade travels with the picture: it changes during the transition, not before it.
        const duration = desc.snap ? 0 : describe().timeFadeMs === 2500 ? 2500 : plan.kind === "black" || plan.kind === "white" ? 0 : Math.max(plan.duration, 360);
        const gradeStart = plan.split ? now + plan.duration * plan.split[0] : plan.kind === "black" ? now + plan.duration * 0.42 : plan.kind === "white" ? now + plan.duration * 0.36 : now;
        setGrade(grade, gradeStart, state.layers.length === 1 ? 0 : duration, layer);
        layer.paint(now);
        return layer;
    }
    function setStandIn(layer,grade,now,duration) {
        layer.setCorrection(correctionOf(grade,layer.time),grade,registryOf().version,now,duration);
    }
    // The light the scene names: a change glides over its ms (snap, skipping and 「减少动态」 jump). Under 「减少动态」 the
    // background is the picture as it is: no light at all.
    function aimLight(desc,now) {
        const to=desc.reducedMotion?null:desc.backdropLight||null,key=JSON.stringify(to);
        if(key===state.light.key)return;
        const light=state.light,neutral=light.current||to&&{...to,ambient:1,warmth:0,sun:0,glow:0,point:0,vignette:0,pulse:0};
        light.key=key;light.from=neutral;light.to=to;light.start=now;light.ms=desc.snap||desc.skipping||!light.seen?0:to?to.ms:1200;light.seen=true;
        if(!to&&light.current)light.to={...light.current,ambient:1,warmth:0,sun:0,glow:0,point:0,vignette:0,pulse:0,off:true};
    }
    function tickLight(now) {
        const light=state.light;
        if(!light.to){light.current=null;light.moving=false;return null;}
        const t=light.ms>0?galClamp01((now-light.start)/light.ms):1,e=galEase.inOutSine(t),from=light.from||light.to,to=light.to;
        const mix=(a,b)=>a+(b-a)*e,mix3=(a,b)=>a.map((v,i)=>mix(v,b[i]));
        // a point light out of the dark takes its place at once; it does not slide in from where nothing shone
        const at=from.point>0.001?from:to;
        const current={ambient:mix(from.ambient,to.ambient),warmth:mix(from.warmth,to.warmth),glow:mix(from.glow,to.glow),sunX:mix(from.sunX,to.sunX),sunY:mix(from.sunY,to.sunY),sun:mix(from.sun,to.sun),
            pointX:mix(at.pointX,to.pointX),pointY:mix(at.pointY,to.pointY),pointNear:mix(at.pointNear,to.pointNear),pointColor:mix3(at.pointColor,to.pointColor),point:mix(from.point,to.point),
            pointRadius:mix(at.pointRadius,to.pointRadius),pulse:mix(from.pulse,to.pulse),vignette:mix(from.vignette,to.vignette),vignetteColor:mix3(from.vignetteColor,to.vignetteColor),ms:to.ms};
        // a heartbeat: two beats a second, the second softer
        const s=now/1000*5.2,beat=Math.pow(Math.max(0,Math.sin(s)),6)+0.5*Math.pow(Math.max(0,Math.sin(s-0.7)),6);
        current.beat=1-current.pulse+current.pulse*(0.45+0.9*beat);
        light.moving=t<1||current.pulse>0.001&&current.point>0.001;
        if(t>=1&&to.off){light.to=null;light.from=null;light.current=null;light.moving=false;return null;}
        light.current=current;
        return current;
    }
    // the maps of a picture, loaded once by url; null until all its maps have arrived (or when one fails: no maps, the light
    // still shows on the flat picture)
    function mapsOf(relight) {
        if(!relight?.depth||!relight.normal)return null;
        const key=JSON.stringify([relight.depth,relight.normal,relight.glow||'']);
        let entry=state.maps.get(key);
        if(!entry){
            entry={textures:null,urls:[relight.depth,relight.normal,relight.glow].filter(Boolean)};state.maps.set(key,entry);
            Promise.all(entry.urls.map(url=>loadTexture(url))).then(([depth,normal,glow])=>{if(!state.destroyed)entry.textures={depth,normal,...(glow?{glow}:{})};},
                error=>{if(!state.destroyed&&String(error&&error.message)!=='cancelled'&&typeof recordAssetWarning==='function')recordAssetWarning({code:'missing-asset',module:'backgrounds',url:entry.urls[0]});});
        }
        return entry;
    }
    function update(desc,registry,now) {
        if(state.destroyed)return;
        latest=desc;currentRegistry=registry;state.clock=now;
        aimLight(desc,now);
        const gradeMs = desc.snap ? 0 : desc.timeFadeMs === 2500 ? 2500 : 1200;
        const background = desc.background || null;
        const url = background && background.url || "", identity = background?.identity;
        // an initial scene.clear still needs the empty backdrop that releases figure entry.
        if (state.bg.target === null || background?.identity !== state.bg.identity || !background && state.bg.target) {
            const request=++sequence;
            state.bg.identity = background?.identity; state.bg.failed = false;
            state.bg.target = url;
            const kind = background && background.transition || "fade", grade = desc.grade || "";
            const top = state.layers[state.layers.length - 1];
            if (top && top.url && top.identity === background?.identity) { state.bg.pending = ""; top.time = background && background.time || ""; setGrade(grade, now, gradeMs, top); setStandIn(top, grade, now, gradeMs); }
            else if (!url) { state.bg.pending = ""; startLayer("", generated.empty, kind, grade, now); }
            else {
                state.bg.pending = url;
                loadTexture(url).then(function (texture) {
                    if (state.destroyed || request!==sequence || state.bg.identity !== identity) return;
                    state.bg.pending = "";
                    startLayer(url, texture, kind, describe().grade || "", state.clock);
                }, function (error) {
                    if (state.destroyed || String(error && error.message) === "cancelled") return;
                    if (request!==sequence || state.bg.identity !== identity) return;
                    state.bg.pending = ""; state.bg.failed = true;
                    if (typeof recordAssetWarning === "function") recordAssetWarning({ code: "missing-asset", module: "backgrounds", url });
                    // a failed candidate never removes the last-good background; with none yet, the empty one still releases the figures.
                    if (!state.layers.length) startLayer("", generated.empty, kind, describe().grade || "", state.clock);
                });
            }
        } else if (!state.bg.pending && ((desc.grade || "") !== state.grade.name || registryOf().version !== state.grade.version0)) {
            const top = state.layers[state.layers.length - 1];
            if (top) top.time = background && background.time || "";
            setGrade(desc.grade || "", now, gradeMs, top);
            if (top) setStandIn(top, desc.grade || "", now, gradeMs);
        }
    }
    function paint(now) {
        if(state.destroyed)return {coverAlpha:0,coverColor:0,lidsShut:0,barsIn:0,barsOut:false,pruned:false};
        let pruned=false;
        let coverAlpha = 0, coverColor = 0, lidsShut = 0, barsIn = 0, barsOut = false;
        const light = tickLight(now);
        state.mapsFading = false;
        for (let i = 0; i < state.layers.length; i++) {
            const layer = state.layers[i];
            layer.setLight(layer.url ? light : null, layer.relightMaps?.textures || null, now);
            if (light && layer.maps && now - layer.mapsAt < 450) state.mapsFading = true;
            const frame = layer.paint(now);
            if (!frame) continue;
            if (frame.cover > coverAlpha) { coverAlpha = frame.cover; coverColor = frame.color; }
            if (frame.lids > lidsShut) lidsShut = frame.lids;
            if (frame.bars > barsIn) { barsIn = frame.bars; barsOut = frame.out; }
            if (frame.done) {
                layer.finish();
                // Everything under a finished layer is hidden: release it.
                state.layers.splice(0, i).forEach(layer=>layer.destroy());
                i = 0;
                pruned=true;
            }
        }
        tickGrade(now);
        // maps no layer shows any more are let go (their textures leave with the next prune)
        if (pruned) { const shown = new Set(state.layers.map(layer => layer.relightMaps)); for (const [key, entry] of state.maps) if (!shown.has(entry)) state.maps.delete(key); }
        return {coverAlpha,coverColor,lidsShut,barsIn,barsOut,pruned};
    }
    // The figures' grade blends from whatever is on screen now (also mid-blend) to the new one.
    // The looks arriving (or reloading) re-grade to the same name with the new matrices.
    // A picture whose light can be measured (figure-light.cjs) lights the figures instead of the fixed time grade; the
    // empty stage, videos and unreadable pictures keep the time grade.
    function setGrade(name, start, duration, layer) {
        const grade = state.grade, version = registryOf().version;
        const field = layer && layer.url ? light.field(light.measure(layer.texture), correctionOf(name, layer.time)) : null;
        if (grade.name === name && grade.version0 === version && grade.lightTo === field) return;
        grade.from = grade.current || galMatrix.identity(); grade.lightFrom = grade.light; grade.lightTo = field;
        grade.to = field ? galMatrix.identity() : describe().packLayers?.figureGrade || galTimeGrade(registryOf(), name).grade;
        grade.start = start; grade.duration = duration; grade.name = name; grade.version0 = version; grade.t = -1;
    }
    function tickGrade(now) {
        const grade = state.grade;
        if (!grade.to) return;
        const t = galEase.inOutSine(grade.duration > 0 ? galClamp01((now - grade.start) / grade.duration) : now >= grade.start ? 1 : 0);
        const next = galMatrix.mix(grade.from, grade.to, t);
        const moved = Math.abs(t - grade.t) > 1e-4 && (grade.lightFrom || grade.lightTo);
        if (!grade.current || moved || next.some((value, i) => Math.abs(value - grade.current[i]) > 1e-4)) {
            grade.current = next; grade.t = t; grade.light = light.mix(grade.lightFrom, grade.lightTo, t);
            grade.ui = grade.light ? galMatrix.multiply(light.flat(grade.light), next) : next; grade.version++;
        }
    }


    const api={update,paint,restart(layer,kind,grade,now){if(state.destroyed)return null;return startLayer(layer.url,layer.texture,kind,grade,now);},
        // the light still gliding or beating (the scene keeps drawing), the relight maps' urls (kept from the texture prune)
        get lighting(){return state.light.moving||state.mapsFading||[...state.maps.values()].some(entry=>!entry.textures&&state.layers.some(layer=>layer.relightMaps===entry));},
        get mapUrls(){return [...state.maps.values()].flatMap(entry=>entry.urls);},
        get layers(){return state.layers.slice();},get pending(){return state.bg.pending;},get grade(){return {...state.grade};},
        dispose(){if(state.destroyed)return;state.destroyed=true;sequence++;scenes.delete(api);const errors=[];for(const layer of state.layers.splice(0))try{layer.destroy();}catch(error){errors.push(error);}if(errors.length)throw new AggregateError(errors,'Background cleanup failed');}};
    scenes.add(api);return api;
}
return {create,dispose(){if(disposed)return;disposed=true;const errors=[];for(const scene of [...scenes])try{scene.dispose();}catch(error){errors.push(error);}if(errors.length)throw new AggregateError(errors,'Background scenes cleanup failed');}};
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStageBackgrounds};
