function createStageLayeredFigures({document,compositor}) {
const {urls:layeredSpriteUrls,paint:layeredSpritePaint,voice:layeredSpriteVoice}=compositor;
const entries=new Set();let disposed=false;
function layeredSpriteClearScene(entry) {
    entries.delete(entry);const texture=entry.spriteTexture;
    entry.spriteTexture=null;entry.spriteCanvas=null;entry.spriteEvent='';entry.spriteBundleKey='';
    texture?.destroy(true);
}
function layeredSpriteTickScene(entry, textures, PIXI, enabled) {
    if(disposed)return false;
    entries.add(entry);
    const bundle = entry.figure.spriteBundle;
    if (!bundle) { if (entry.spriteTexture) layeredSpriteClearScene(entry); return false; }
    const sprite = entry.sprite;
    if (!sprite || entry.loadedIdentity !== entry.figure.identity) return true;
    if (entry.spriteBundleKey !== bundle.revision) { layeredSpriteClearScene(entry); entry.spriteBundleKey = bundle.revision; entries.add(entry); }
    const images = new Map();
    for (const url of layeredSpriteUrls(bundle)) {
        const record = textures.get(url), source = record?.ready && record.texture?.baseTexture?.resource?.source;
        if (!source) { sprite.texture = entry.baseTexture; return true; }
        images.set(url, source);
    }
    const voice = layeredSpriteVoice(entry.figure.spriteVoiceKey, entry.figure.audio, enabled);
    const event = bundle.view.blink?.blend === 'replace' ? voice + '|' + (entry.spriteBlink || 'open') : voice;
    if (entry.spriteEvent !== event) {
        try {
            entry.spriteCanvas ||= document.createElement('canvas');
            layeredSpritePaint(entry.spriteCanvas, bundle, images, voice, entry.spriteBlink);
            if (!entry.spriteTexture) entry.spriteTexture = PIXI.Texture.from(entry.spriteCanvas);
            else entry.spriteTexture.baseTexture.update();
            entry.spriteEvent = event;
        } catch (error) {
            sprite.texture = entry.baseTexture;
            if (entry.spriteFault !== bundle.key) console.warn('[layered-sprite] stage retained base', error);
            entry.spriteFault = bundle.key; return true;
        }
    }
    sprite.texture = entry.spriteTexture || entry.baseTexture;
    return true;
}
return {tick:layeredSpriteTickScene,clear:layeredSpriteClearScene,dispose(){
    if(disposed)return;disposed=true;const errors=[];
    for(const entry of [...entries])try{layeredSpriteClearScene(entry);}catch(error){errors.push(error);}
    if(errors.length)throw new AggregateError(errors,'Layered figure cleanup failed');
}};
}
// Plugin-owned scene composition; only shared execution services cross the host seam.
function createStageScene({React,window,document,math,modules:stageViews,services={},figureScale={},lighting={},lookMath={},reading:stageReading,quality:stageQuality}){
const {galFigureRects, galCropHidden, galBodyReport, galFrameRate, galFrameDue, galMeshHead, galDisplayMatrix, galSpring, galSpringValue, galBlinkLids, galSlashBars, galFigureCutFrame, galFigureMatrix, galFigureInit, galFigureStep, galFigureGone, galShotFrame, galVisibleFrame, galFrameMix, galFramedHead, galCloseFrame, galChoiceReserveTop, galHeadroomShift, galFaceRestFrame, galFaceRestUpdate, galFaceUnion, galFaceClamp, galHopReduced, galBlinkCalm, galBodyActAt, galSceneMerge}=math;
const {FIGURE_DISPLAY,figureSceneFrame,figureSceneUpdate,figureMixedWarning,resolveFigureSizing}=figureScale;
const {stageLighting,stageApplyLight}=lighting;
const {GAL_LOOKS_EMPTY,galLookRegistry,galLookResolve}=lookMath;
const {foreground:forkForeground,lipSync:forkLipSync,loadPixi:loadPixiRuntime,resolution:galResolution,subscribeResolution:galResolutionSubscribe}=services;
const {urls:layeredSpriteUrls,voice:layeredSpriteVoice}=services.layered || {};
const {paint:stagePaintEmpty,palette:stageEmptyPalette}=services.canvas || {};
const {Image,MessageChannel,MutationObserver,ResizeObserver,performance}=window;
const getComputedStyle=(...args)=>window.getComputedStyle(...args),setTimeout=(...args)=>window.setTimeout(...args);
const galFigureSources=new WeakMap(),instances=new Set();let disposed=false;
const GAL_COVER_SETTLE_MS = 600, GAL_COVERED_FPS = 10, GAL_SETTLE_MS = 4000;
const GAL_SIGNATURE_SKIP = new Set(["audio", "effectTables", "safety", "tapMedia", "tapGate", "preload", "presentationRevision", "spriteVoiceKey"]);
const figureRenderers=new Map();
function registerFigureRenderer(kind,factory){
    if(disposed)throw new Error('Stage scene disposed');
    if(figureRenderers.has(kind))throw new Error('Figure renderer already registered: '+kind);
    figureRenderers.set(kind,factory);
    return ()=>{if(figureRenderers.get(kind)===factory)figureRenderers.delete(kind);};
}
registerFigureRenderer('spine',scene=>scene.spine());
function create(host,options){
    if(disposed)throw new Error('Stage scene disposed');
    const rollback=[], own=(value,release)=>{rollback.push(()=>release(value));return value;};
    try{
        const instance=galCreateScene(host,options,own),destroy=instance.destroy;
        rollback.length=0;let closed=false;
        instance.destroy=()=>{if(closed)return;closed=true;instances.delete(instance);if(window.forkGalDebug===instance.debug)delete window.forkGalDebug;destroy();};
        instances.add(instance);return instance;
    }catch(error){
        const errors=[error];for(const release of rollback.reverse())try{release();}catch(cleanup){errors.push(cleanup);}
        if(errors.length>1)throw new AggregateError(errors,'Stage scene initialization failed');throw error;
    }
}
function galSyncFaceOrientation(root, figures) {
    if (!root) return;
    const scales = new Map();
    figures.forEach(entry => { const image = entry.sprite || entry.model; if (image) scales.set(entry.figure.alias, image.scale.x < 0 ? "-1" : "1"); });
    root.querySelectorAll("[data-face-actor]").forEach(node => {
        const flip = scales.get(node.getAttribute("data-face-actor")) || "1";
        if (node.style.getPropertyValue("--face-flip") !== flip) node.style.setProperty("--face-flip", flip);
    });
}
function galCreateScene(host, options, own) {
    const ownDispose = value => own(value, item => item.dispose());
    const layered = ownDispose(createStageLayeredFigures({document,compositor:services.layered || {}}));
    const {clear:layeredSpriteClearScene,tick:layeredSpriteTickScene}=layered;
    const warnings=new Map();
    const recordAssetWarning=warning=>{warnings.set(JSON.stringify(warning),warning);if(warnings.size>50)warnings.delete(warnings.keys().next().value);};
    const assetDiagnostics=()=>[...warnings.values()];
    const node=value=>own(value,item=>{if(!item.destroyed && !item.parent)item.destroy({children:true});});
    const PIXI = window.PIXI, onError = options.onError || (() => {}), onDebug = options.onDebug || (() => {});
    const galTier = value => value === "low" ? "saver" : ["high", "medium", "saver"].includes(value) ? value : "high";
    let tier = galTier(options.quality), quality = tier === "saver" ? "low" : "high";
    const refreshRate = options.refreshRate || window.screen && window.screen.refreshRate, isHandheld = options.handheld || (() => false);
    let handheld = isHandheld();
    const app = own(new PIXI.Application({ resizeTo: host, backgroundColor: 0x0b0812, backgroundAlpha: 1, antialias: true, autoDensity: true,
        resolution: galResolution(tier, undefined, handheld), powerPreference: "high-performance" }), value=>value.destroy(true,{children:true}));
    host.appendChild(app.view);
    app.renderer.plugins.interaction.useSystemTicker = false;
    app.renderer.plugins.interaction.autoPreventDefault = false;
    app.renderer.on("resize", () => {
        if (state.destroyed) return;
        if (state.desc) app.render();
        if (isHandheld() !== handheld) applyQuality(tier);
    });
    app.ticker.maxFPS = galFrameRate(tier, true, refreshRate, stageReading.get().frameCap, handheld);
    const tickerUpdate = app.ticker.update, pace = { last: 0, next: 0, fps: 0, vsync: 0 };
    const generated = stageViews.sceneGraphics.textures(PIXI, host);
    for(const texture of Object.values(generated))own(texture,value=>value.destroy(true));
    const box = () => node(new PIXI.Container());
    const world = box(), backdrop = box(), layersBox = box(), vignette = node(new PIXI.Sprite(generated.vignette));
    const backFx = box(), figuresBox = box(), frontFx = box(), emotesBox = box(), overlay = box();
    figuresBox.sortableChildren = true;
    backdrop.addChild(layersBox, vignette);
    const thinking = ownDispose(stageViews.monologue.create({PIXI,world}));
    world.addChild(backdrop, thinking.sprite, backFx, figuresBox, frontFx, emotesBox);
    const cover = node(new PIXI.Sprite(PIXI.Texture.WHITE)), phoneShade = node(new PIXI.Sprite(PIXI.Texture.WHITE)), lids = node(new PIXI.Graphics());
    cover.alpha = 0; cover.visible = false; phoneShade.tint = 0; phoneShade.alpha = 0; phoneShade.visible = false; lids.visible = false;
    overlay.addChild(phoneShade, cover, lids);
    const bust = ownDispose(stageViews.bust.create({PIXI,renderer:app.renderer,Image}));
    const offstageBox = box();
    const call = ownDispose(stageViews.callViews.create({PIXI,renderer:app.renderer,screen:app.screen,canvas:app.view,tune}));
    app.stage.addChild(world, bust.sprite, overlay, call.container);
    const filters = {
        world: stageViews.sceneGraphics.filters(world, app.screen, ["timeGrade", "grade", "soften", "screen", "film", "beatBlur", "glitch", "shock"], true), backdrop: stageViews.sceneGraphics.filters(backdrop, app.screen, ["blur", "bloom"], true),
        backFx: stageViews.sceneGraphics.filters(backFx, null, null, true), figures: stageViews.sceneGraphics.filters(figuresBox, null, null, true), frontFx: stageViews.sceneGraphics.filters(frontFx, null, null, true), overlay: stageViews.sceneGraphics.filters(overlay, app.screen)
    };
    function tune(filter) {
        filter.resolution = filter.forkLowRes ? 1 : app.renderer.resolution;
        filter.multisample = tier !== "high" || filter.forkSingleSample ? PIXI.MSAA_QUALITY.NONE : PIXI.MSAA_QUALITY.MEDIUM;
        return filter;
    }
    stageViews.effects.loadFilters().catch(error => console.warn("[fork-gal-scene] pixi-filters", error));
    const cameraMotion=stageViews.sceneCamera.create();
    let closeHead=null;
    const sceneLayout=ownDispose(stageViews.castLayout.create({drawn:kind=>renderers.has(kind)}));
    const cast=ownDispose(stageViews.cast.create({build:(figure,pending)=>addFigure(figure,!pending),release:destroyFigure}));
    const state = {
        desc: null, override: null, debugEffects: [], destroyed: false, figures: cast.entries, seen: new Set(),
        camera: cameraMotion.snapshot(), dof: galSpringValue(0),
        frames: [], lastPrune: 0, clock: performance.now(), timeScale: 1, preview: null, previewCount: 0, videoBlend: 1, offstage: new Map()
    };
    function describe() {
        const light = state.override && state.override.light, registry = registryOf(), base = state.desc || {};
        const lighting = light ? stageApplyLight(stageLighting(state.override.lighting || base.lighting || base.light, registry.list), light, registry.list) : state.override && state.override.lighting;
        const extra = lighting ? { lighting, grade: galLookResolve(registry, lighting, base.autoGrade || base.grade || "").grade } : null;
        const desc = galSceneMerge(state.desc || {}, extra ? Object.assign({}, state.override, extra) : state.override);
        if (desc.background && desc.background.variantUrls) {
            const background = desc.background, time = desc.grade || "day", variant = background.variantUrls[time];
            desc.background = { ...background, url: variant || background.baseUrl || background.url, time: variant ? time : background.baseTime || "" };
        }
        return state.preview ? Object.assign({}, desc, { looks: registry }) : desc;
    }
    function registryOf() {
        const base = state.desc && state.desc.looks || GAL_LOOKS_EMPTY;
        if (!state.preview) return base;
        if (state.preview.base !== base) {
            const list = base.list.filter(entry => entry.id !== "preview").concat([{ id: "preview", label: (globalThis.__dshTavernT?.("skills.de61aa8e") ?? "预览"), meaning: "", time: false, params: state.preview.params, source: "debug" }]);
            state.preview.base = base; state.preview.registry = galLookRegistry(list, base.version * 1000 + (++state.previewCount));
        }
        return state.preview.registry;
    }
    const effects = own(stageViews.effects.create({ PIXI, app, world, backdrop, backFx, frontFx, emotes: emotesBox, overlay, filters, tune, quality: () => quality, headOf }), value=>value.destroy());
    const textures = ownDispose(stageViews.sceneTextures.create({PIXI,upload:texture=>app.renderer.plugins.prepare?.upload(texture)}));
    const figureAssets = ownDispose(stageViews.figureAssets.create({PIXI,renderer:app.renderer,screen:app.screen,textures,document,centred:math.galCentredAnatomy}));
    const figureVideos = ownDispose(stageViews.figureVideos.create({PIXI,blend:()=>state.videoBlend}));
    const renderers = new Map();
    for(const [kind,factory] of figureRenderers)renderers.set(kind,ownDispose(factory({PIXI,app,state,emotes:emotesBox,figures:figuresBox,onError,commit:commitFigureReplacement,lifeOn:figureLifeOn,tune,spine:createSpineRenderer})));
    const loadTexture = textures.load;
    function pruneTextures() {
        const keep = new Set(describe().preload || []);
        backgrounds.layers.forEach(layer => keep.add(layer.url));
        if (backgrounds.pending) keep.add(backgrounds.pending);
        [...state.figures.values(), ...state.offstage.values(), ...[...state.offstage.values()].map(entry => entry.next).filter(Boolean)].forEach(entry => {
            if (entry.src) keep.add(entry.src); if (entry.pendingSrc) keep.add(entry.pendingSrc);
            layeredSpriteUrls(entry.figure.spriteBundle).forEach(url => keep.add(url));
            stageViews.figureBlink.urls(entry.figure.blinkBundle).forEach(url => keep.add(url));
            (entry.fading || []).forEach(item => keep.add(item.url));
        });
        textures.prune(keep,describe().visit);
    }
    const backgrounds = ownDispose(stageViews.backgrounds.create({PIXI,screen:app.screen,container:layersBox,generated,tune,loadTexture,warn:recordAssetWarning}));
    function tickBackdrop(now) {
        const desc=describe(),background=desc.background;
        backgrounds.update(desc,registryOf(),now);
        if (state.figureCut && !backgrounds.pending) {
            const cut = state.figureCut;
            if (!cut.layer) {
                let top = backgrounds.layers[backgrounds.layers.length - 1];
                if (top && top.start < cut.since) { backgrounds.restart(top, background?.transition || "fade", desc.grade || "", now); top = backgrounds.layers[backgrounds.layers.length - 1]; }
                cut.layer = top;
            }
            const layer = cut.layer, plan = layer?.plan, progress = plan?.duration ? (now - layer.start) / plan.duration : 1, frame = galFigureCutFrame(plan, progress);
            state.figureCutAlpha = frame.alpha;
            if (frame.swap) state.figureScale = figureSceneUpdate(state.figureScale, cut.snapshot, now, true);
            if (progress >= 1) { state.figureCut = null; state.figureCutAlpha = 1; }
        }
        const {coverAlpha,coverColor,lidsShut,barsIn,barsOut,pruned}=backgrounds.paint(now);
        if(pruned)state.lastPrune=0;
        cover.tint = coverColor; cover.alpha = coverAlpha; cover.visible = coverAlpha > 0.002;
        lids.clear(); lids.visible = lidsShut > 0.002 || barsIn > 0.002;
        const shapes = lidsShut > 0.002 ? galBlinkLids(lidsShut, app.screen.width, app.screen.height) : barsIn > 0.002 ? galSlashBars(barsIn, app.screen.width, app.screen.height, barsOut) : [];
        for (const shape of shapes) { lids.beginFill(0x000000, 1); lids.drawPolygon(shape); lids.endFill(); }
        vignette.width = app.screen.width * 1.04; vignette.height = app.screen.height * 1.04;
        vignette.position.set(-app.screen.width * 0.02, -app.screen.height * 0.02);
    }
    function addFigure(figure, attach = true) {
        const container = new PIXI.Container(); container.visible = false;
        const entry = { key: figure.key, kind: figure.kind, identity:figure.identity, url: figure.url || "", src: "", pendingSrc: "", container, figure, leaving: false, leavingSince: 0,
            model: null, loading: false, sprite: null, fading: [], mood: null, mouth: 0, param: null, act: null, started: false,
            idle: stageViews.figureIdle.galIdleState(stageViews.figureIdle.galIdleSeed(figure.key)), tapReaction: null };
        entry.appearance=stageViews.figureAppearance.create({PIXI,container,tune});
        entry.filters=entry.appearance.filters;
        entry.blink=stageViews.figureBlink.create({PIXI,textures,allowed:()=>blinkAllowed(entry)});
        Object.defineProperty(entry,'spriteBlink',{get:()=>entry.blink.phase()});
        entry.breath = entry.idle.jitter.phase * Math.PI * 2; entry.breathMs = 4500 * entry.idle.jitter.period;
        entry.pose=stageViews.figurePose.create({kind:entry.kind,phase:entry.breath,period:entry.breathMs});
        figuresBox.addChild(container);
        if (!attach) entry.swap = true;
        return entry;
    }
    function commitFigureReplacement(entry) {
        // A loaded picture / model brings its own (head-normalised) anatomy: the cast layout reads it (figureLayout).
        state.figureLoads = (state.figureLoads || 0) + 1;
        cast.commit(entry);
    }
    // A lit figure whose feet stand on the stage casts a soft contact shadow on the floor, away from the light.
    function tickContactShadow(entry,H) {
        const rest=entry.figureResolved,lit=entry.light,sprite=entry.sprite;
        const on=Boolean(lit&&lit[11]>0&&rest?.mode==="physical"&&sprite&&rest.feet<=sprite.texture.height&&rest.support.y<H&&entry.container.visible);
        if(!on){if(entry.contact)entry.contact.visible=false;return;}
        if(!entry.contact){
            entry.contact=new PIXI.Sprite(generated.contact);entry.contact.anchor.set(.5);entry.contact.zIndex=-1;figuresBox.addChild(entry.contact);
        }
        const span=rest.poseSpan,c=entry.contact;
        c.visible=true;c.width=span*.36;c.height=span*.06;c.position.set(rest.support.x-lit[9]*span*.05,rest.support.y-span*.004);
        c.alpha=.55*lit[11]*entry.alpha.v;
    }
    function destroyFigure(entry) {
        if(entry.dead)return;
        entry.dead=true;
        cast.forget(entry);
        const errors=[];
        const release=action=>{try{action();}catch(error){errors.push(error);}};
        if(entry.replacement){const replacement=entry.replacement;entry.replacement=null;release(()=>destroyFigure(replacement));}
        release(()=>releaseTapStills(entry));
        if(renderers.has(entry.kind))release(()=>renderers.get(entry.kind).release(entry));
        if(entry.warp){const warp=entry.warp;entry.warp=null;release(()=>warp.destroy());}
        release(()=>entry.blink.dispose());
        release(()=>layeredSpriteClearScene(entry));
        release(()=>entry.appearance.dispose());
        if(entry.contact){const contact=entry.contact;entry.contact=null;release(()=>contact.destroy());}
        release(()=>entry.pose.dispose());
        if(entry.video){const video=entry.video;entry.video=null;release(()=>video.destroy());}
        release(()=>entry.figureAsset?.destroy());
        entry.figureAsset=null;entry.spineFigure=null;
        for(const item of entry.fading){if(item.video)release(()=>item.video.destroy());release(()=>item.asset?.destroy());}
        entry.fading=[];
        release(()=>entry.container.destroy({children:true}));
        state.lastPrune=0;
        // A failed release must not invalidate the replacement or prevent the remaining figures from retiring.
        if(errors.length)console.warn('[fork-gal-scene] figure cleanup failed',new AggregateError(errors,'Figure cleanup failed'));
    }
    // the runtime loads with the first Spine figure; the figure then becomes a
    // sprite-like body (entry.sprite) placed and sized by the static path, from its rest-pose frame and pack anatomy.
    function createSpineRenderer(){
        return {spriteBased:true,load:loadSpine,tick:tickSpine,
            hit: (entry,point)=>stageViews.figureTap.galTapHitSpine(entry.sprite,entry.spineFigure?.spine,point,app.renderer,PIXI),
            react(entry,reaction){if(reaction.animation)entry.tapAnimation={animation:reaction.animation,base:entry.figure.animation,until:performance.now()+stageViews.figureIdle.FIGURE_LIFE.animationMs};},
            release(){},set(){},reload(){},dispose(){}};
    }
    function loadSpine(entry) {
        if (entry.loading || entry.sprite || entry.failed || !entry.url) return;
        entry.loading = true;
        const identity = entry.figure.identity, config = entry.figure.spine || {};
        const input=entry.figure.figureSizing;
        figureAssets.spine({url:entry.url,identity,config,input,animation:entry.figure.animation}).then(function(asset){
            entry.loading=false;
            if(!asset)return;
            if(entry.dead || state.destroyed){asset.destroy();return;}
            try {
                entry.container.addChildAt(asset.sprite,0);
                entry.figureAsset=asset;entry.figureCandidate=asset.candidate;entry.spineFigure=asset.spine;
                entry.sprite=asset.sprite;entry.loadedIdentity=identity;
                commitFigureReplacement(entry);
            }catch(error){asset.destroy();throw error;}
        }).catch(function(error){
            entry.loading=false;entry.failed=true;
            if(!entry.dead)onError((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageScene.923245e1", { p0: String(error&&error.message||error) }) : ("Spine 模型加载失败："+String(error&&error.message||error))));
        });
    }
    // Emotion → track 0, audible voice → track 1; the skeleton only advances while visible.
    function tickSpine(entry, figure, desc) {
        const model = entry.spineFigure;
        model.mood(spineAnimation(entry, figure));
        const level = figure.speaking && !desc.skipping && !document.hidden ? forkLipSync.level(figure.audio) : 0;
        model.voice(level, figure.talk, performance.now());
        if (entry.container.visible) model.update(app.ticker.deltaMS * state.timeScale / 1000);
    }

    function showStatic(entry, src) {
        if (!src) return;
        const identity = entry.figure.identity;
        if (entry.sprite && identity === entry.loadedIdentity) { entry.pendingSrc = ""; return; }
        if (entry.pendingSrc && identity === entry.pendingIdentity) return;
        entry.pendingSrc = src; entry.pendingIdentity = identity;
        const request=(entry.pictureRequest||0)+1;entry.pictureRequest=request;
        figureAssets.picture({src,input:entry.figure.figureSizing}).then(function(asset){
            if(!asset)return;
            if(entry.dead || state.destroyed || entry.pictureRequest!==request || entry.pendingIdentity!==identity || entry.figure.identity!==identity){asset.destroy();return;}
            try {
                const sprite=asset.sprite,texture=sprite.texture;
                entry.container.addChildAt(sprite,0);
                if(entry.sprite){entry.sprite.texture=entry.baseTexture;layeredSpriteClearScene(entry);clearBlink(entry);entry.fading.push({sprite:entry.sprite,asset:entry.figureAsset,url:entry.src,start:state.clock});}
                entry.figureAsset=asset;entry.figureCandidate=asset.candidate;
                entry.sprite=sprite;entry.src=src;entry.loadedIdentity=identity;entry.baseTexture=texture;entry.pendingSrc='';
                commitFigureReplacement(entry);
            }catch(error){asset.destroy();throw error;}
        }).catch(function(error){
            if(String(error&&error.message)!=='cancelled')console.warn('[fork-gal-scene] portrait failed',src,error);
            if(entry.pictureRequest===request)entry.pendingSrc='';
        });
    }
    // authored blink overlay.
    function clearBlink(entry) { entry.blink.reset(); }
    function blinkAllowed(entry) {
        return !state.destroyed && !entry.dead && !entry.leaving && entry.container.visible && world.visible && !document.hidden && !galBlinkCalm() && !entry.videoShown;
    }
    function tickBlink(entry) {
        entry.blink.update({bundle:entry.figure.blinkBundle,sprite:entry.sprite,baseTexture:entry.baseTexture,
            ready:entry.loadedIdentity===entry.figure.identity,rhythm:entry.idle.jitter.blink});
    }
    const ENTER_SWITCH_MS = 40;
    function tickFigureVideo(entry, figure, desc, dt) {
        const video = entry.loadedIdentity === figure.identity ? figure.video : entry.videoSprite === entry.sprite ? entry.videoMotion : null;
        const key = video ? JSON.stringify([video.source.packId, video.source.bundleKey, video.source.hash, video.talk?.bundleKey, video.talk?.hash, video.rect]) : '';
        if (entry.videoKey !== key || entry.videoSprite !== entry.sprite) {
            const old = entry.video, shown = entry.videoShown, before = entry.videoMotion;
            entry.video = null; entry.videoShown = false;
            const leaving = old && entry.videoSprite !== entry.sprite ? entry.fading.find(item => item.sprite === entry.videoSprite) : null;
            const into = leaving && shown && video && before?.outfit === video.outfit && !old.entering() ? before.into?.[video.image] : null;
            if (leaving) leaving.video = old; else old?.destroy();
            entry.video = key && entry.sprite ? figureVideos.attach(entry.sprite, into ? {...video, enter: {...into, clip: old.lend(video.image)}} : video) : null;
            if (into && entry.video) leaving.held = entry.video;
            entry.videoKey = key; entry.videoSprite = entry.sprite;
        }
        entry.videoMotion = video;
        const speaks = Boolean(figure.speaking && !desc.skipping);
        const mouth = speaks ? layeredSpriteVoice('video:' + figure.spriteVoiceKey, figure.audio, true) : 'closed';
        const talking = mouth !== 'initial' && mouth !== 'closed';
        const moving = !entry.leaving && entry.container.visible && world.visible && !desc.reducedMotion && !desc.skipping;
        for (const item of entry.fading) {
            if (item.video) { item.video.update({on: moving, talking}); item.video.tick(dt); }
            if (!item.held) continue;
            const entering = item.held.entering(); item.start = state.clock;
            if (entering !== 'pending') { item.held = null; if (entering === 'on') item.ms = ENTER_SWITCH_MS; }
        }
        if (!entry.video) return;
        const tapped = Boolean(entry.tapTexture && entry.sprite.texture === entry.tapTexture.texture);
        const stillSpeaks = speaks && Boolean(figure.spriteBundle) && !entry.video.talks() && !entry.video.entering();
        entry.video.update({on: moving && !tapped && !stillSpeaks, talking});
        entry.videoShown = entry.video.tick(dt);
    }
    const GAL_NO_FIGURES = [];
    let castMeasure=null;const widthSeen=new Map();
    function figureLayout(desc,W,H,now) {
        if(!castMeasure||castMeasure.figures!==desc.figures||castMeasure.loads!==state.figureLoads)castMeasure=measureCast(desc);
        const {crops,sizes,widths}=castMeasure;
        const result=sceneLayout.update({plan:desc.figureLayout,figures:desc.figures,W,H,now,
            top:faceEnvironment(desc,W,H).layoutTop,ruler:state.figureScale,loaded:state.figureLoads,crops,sizes,widths,instant:desc.snap||desc.skipping});
        if(result.report&&options.onLayout){state.layoutReport=result.report;reportLayout();}
        return result.layout;
    }
    function measureCast(desc) {
        const crops={},sizes={},widths={};
        for(const figure of desc.figures||[]){
            const entry=figure&&state.figures.get(figure.key);
            const input=(entry?.model?entry.figureSizing:entry?.sprite?.figureInput)||figure?.figureSizing,anatomy=input?.anatomy||figure?.figureSizing?.anatomy;
            if(anatomy&&anatomy.feet>anatomy.visibleBottom)crops[figure.alias]=(anatomy.feet-anatomy.visibleBottom)/(anatomy.feet-(anatomy.headTop??anatomy.figureTop));
            const size=input&&resolveFigureSizing({...input,canvas:input.metrics?.canvas,W:1,H:1});
            if(size?.mode==='physical')sizes[figure.alias]={cm:size.heightCm,ground:size.restHead?(size.support.y-size.restHead.top)/size.displayPx:1};
            const ink=!entry?.model&&entry?.sprite?.forkInkX;
            if(size?.mode==='physical'&&ink&&size.restHead&&size.displayPx>0){
                const per=size.scale/size.displayPx,X=size.supportX,up=y=>(size.groundY-y)/size.displayPx,at=c=>up(size.y+c*size.scale);
                const pictures=widthSeen.get(figure.alias)||new Map();
                pictures.set(ink,{left:(X-ink.x[0])*per,right:(ink.x[1]-X)*per,bodyLeft:Math.max(0,X-ink.body[0])*per,bodyRight:Math.max(0,ink.body[1]-X)*per,
                    face:size.restHead.width/2/size.displayPx,faceTop:up(size.restHead.top),faceChin:up(size.restHead.chin),
                    bands:ink.bands.map(([top,bottom,l,r])=>[at(top),at(bottom),(X-l)*per,(r-X)*per])});
                widthSeen.set(figure.alias,pictures);
            }
            const pictures=[...(widthSeen.get(figure.alias)?.values()||[])];
            if(pictures.length)widths[figure.alias]={...Object.fromEntries(['left','right','bodyLeft','bodyRight','face','faceTop','faceChin'].map(k=>[k,Math.max(...pictures.map(p=>p[k]))])),
                bands:pictures.flatMap(p=>p.bands)};
        }
        const present=new Set((desc.figures||[]).map(figure=>figure?.alias));
        for(const alias of widthSeen.keys())if(!present.has(alias))widthSeen.delete(alias);
        return {figures:desc.figures,loads:state.figureLoads,crops,sizes,widths};
    }
    function reportLayout() { if (options.onLayout && state.layoutReport) options.onLayout({ ...state.layoutReport, ...(state.cameraReport ? { camera: state.cameraReport } : null), ...(state.bodyReport ? { body: state.bodyReport } : null) }); }
    function bodyCentre(entry, goal, W, H) {
        const model = entry.model, node = model || entry.sprite;
        if (!node || entry.leaving || !entry.container.visible || !Number.isFinite(node.forkBodyX)) return null;
        const point = model ? new PIXI.Point(node.forkBodyX, model.internalModel.originalHeight / 2)
            : new PIXI.Point(node.forkBodyX - node.anchor.x * node.texture.width, (0.5 - node.anchor.y) * node.texture.height);
        const p = world.toLocal(point, node), z = goal.zoom || 1, r = goal.rotation || 0;
        return (goal.ax * W + z * (Math.cos(r) * (p.x - goal.fx * W) - Math.sin(r) * (p.y - goal.fy * H))) / W;
    }
    function sampleBodies(W, H) {
        const real = performance.now();
        if (!options.onLayout || !state.layoutReport || real - (state.bodyAt || 0) < 250) return;
        state.bodyAt = real;
        const goal = state.camera.goal, now = {};
        if (goal) state.figures.forEach(entry => { const x = bodyCentre(entry, goal, W, H); if (x != null) now[entry.figure.alias] = Math.round(x * 1000) / 1000; });
        const next = galBodyReport(state.bodyReport, state.bodySample, now);
        state.bodySample = now;
        if (next) { state.bodyReport = next; reportLayout(); }
    }
    function syncFigures(desc, now, W, H) {
        const snapshot = desc.figureScale || state.figureSnapshot || (() => {
            const cast = (desc.figures || []).map(f => resolveFigureSizing({ ...f.figureSizing, canvas: f.figureSizing?.metrics?.canvas, W: 1, H: 1 })).filter(r => r.mode === "physical");
            const hMax = Math.max(0, ...cast.map(r => r.heightCm)) || FIGURE_DISPLAY.REF_MIN_CM;
            const groundRatio = Math.max(0, ...cast.filter(r => r.heightCm === hMax).map(r => r.restHead ? (r.support.y - r.restHead.top) / r.displayPx : 1)) || 1;
            return { version: FIGURE_DISPLAY.version, scene: 0, hMax, groundRatio, rescales: 0 };
        })();
        state.figureSnapshot = snapshot;
        const previousScale = state.figureScale;
        if (previousScale && previousScale.scene !== snapshot.scene && (previousScale.to !== snapshot.hMax || previousScale.groundTo !== (snapshot.groundRatio ?? 1)) && !desc.snap && !desc.skipping) {
            if (state.figureCut?.snapshot.scene !== snapshot.scene) state.figureCut = { snapshot, since: now, layer: null };
            else state.figureCut.snapshot = snapshot;
        } else {
            state.figureScale = figureSceneUpdate(previousScale, snapshot, now, desc.snap || desc.skipping);
            if (desc.snap || desc.skipping) { state.figureCut = null; state.figureCutAlpha = 1; }
            if (state.figureScale !== previousScale && state.figureScale.warning) console.warn("[fork-gal-scene] mid-scene rescale");
        }
        const layout = figureLayout(desc, W, H, now), figures = sceneLayout.project(desc.figures || GAL_NO_FIGURES, layout);
        cast.update(figures,now).forEach(({entry,replacement}) => {
            const figure=entry.figure;
            if(replacement){ if(renderers.has(figure.kind))renderers.get(figure.kind).load(entry);else showStatic(entry,figure.src); return; }
            if (figure.kind === "static") {
                showStatic(entry, figure.src);
                const mouthKey = figure.spriteBundle?.revision || "", blinkKey = figure.blinkBundle?.key || "";
                if (entry.preloadMouth !== mouthKey) { entry.preloadMouth = mouthKey; layeredSpriteUrls(figure.spriteBundle).forEach(url => loadTexture(url).catch(error => console.warn("[layered-sprite] asset failed", url, error))); }
                if (entry.preloadBlink !== blinkKey) { entry.preloadBlink = blinkKey; stageViews.figureBlink.urls(figure.blinkBundle).forEach(url => loadTexture(url).catch(error => console.warn("[fork-gal-scene] blink layer failed", url, error))); }
            }
        });
    }
    function entryOf(alias) {
        for (const entry of state.figures.values()) if (alias && entry.figure && (entry.figure.alias === alias || entry.key === alias) && !entry.leaving && entry.started && entry.figure.visible !== false) return entry;
        return null;
    }
    function headOf(alias, rest, exact) {
        const entry = typeof alias === "object" ? alias : entryOf(alias);
        if (!entry) return null;
        if (rest && entry.restHead) return entry.restHead;
        if(entry.model && renderers.has(entry.kind))return renderers.get(entry.kind).head(entry,exact);
        if (entry.sprite) {
            const sprite = entry.sprite, height = sprite.texture.height, width = sprite.texture.width;
            const metrics = sprite.figureInput?.metrics, m = { ...metrics?.auto, ...metrics?.override };
            const calibrated = entry.figureResolved?.mode === "physical";
            const ht = calibrated ? m.headTop ?? m.faceRect?.[1] : null, ch = calibrated ? m.chin ?? (m.faceRect && m.faceRect[1] + m.faceRect[3]) : null;
            const top = (ht ?? height * (sprite.forkHeadTop || 0)) - height * sprite.anchor.y;
            const chin = (ch ?? (ht ?? height * (sprite.forkHeadTop || 0)) + height * 0.17) - height * sprite.anchor.y;
            const left = (calibrated && m.faceRect ? m.faceRect[0] : width / 2 - height * 0.08) - width * sprite.anchor.x;
            const right = left + (calibrated && m.faceRect ? m.faceRect[2] : height * 0.16);
            const matrix = galDisplayMatrix(sprite, emotesBox, { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });
            const head = galMeshHead([[left, top, right, top, left, chin, right, chin]], matrix, Math.atan2(-matrix.c, matrix.d));
            return exact ? galFaceUnion([head, ...(entry.fading || []).map(item => headOf({ ...entry, sprite: item.sprite }, false, false))]) : head;
        }
        return null;
    }
    function tickFigureLook(entry,desc,now,dt,dofTarget) {
        const figure=entry.figure;
        return entry.appearance.tick({mode:(desc.figureLight&&figure.alias&&desc.figureLight[figure.alias])||figure.light||'',
            defocused:Boolean(dofTarget&&dofTarget!==entry),quality:tier === "high" ? "high" : "low",
            armedOn:stageViews.figureTap.galTapArmed(tapArm,entry.key,performance.now())?1:0,
            reduced:galBlinkCalm(),color:figure.color,now,dt});
    }
    function figureLifeOn(desc) { return Boolean(desc) && !state.destroyed; }
    function staticIdle(entry, desc, dt, now) {
        const reduced = galBlinkCalm(), tap = stageViews.figureTap.galTapFrame(entry.tapReaction, now, reduced);
        const out = { on: false, scaleY: 1, scaleX: tap.scaleX, rotation: tap.tilt * 0.5 * Math.PI / 180, dx: tap.dx, tapY: tap.scaleY };
        const warp = !reduced && entry.kind === "static" && !entry.videoShown && stageViews.figureGeometry.galStaticWarps(entry.figure);
        const active = figureLifeOn(desc) && !reduced && entry.kind === "static" && entry.sprite && entry.container.visible && figuresBox.visible;
        if (active) {
            const frame = stageViews.figureIdle.galStaticIdleStep(entry.idle, dt, warp);
            entry.idleBreath = frame.breath;
            out.on = true; out.scaleY = frame.scaleY; out.scaleX *= frame.scaleX; out.rotation += frame.rotation; out.dx += frame.dx;
            if (warp) {
                if (!entry.warp) { entry.warp = tune(stageViews.figureWarp.galWarpFilter(PIXI)); entry.filters.set("warp", entry.warp, { before: "shade" }); }
                const sprite = entry.sprite;
                if (sprite.forkIdleBody === undefined) sprite.forkIdleBody = stageViews.figureGeometry.galStaticBody(sprite);
                entry.warp.forkSprite = sprite; entry.warp.forkBody = sprite.forkIdleBody;
                entry.warp.forkMotion = [0.0045 * frame.breath, 0.012 * frame.breath, frame.headTilt - tap.tilt * 0.02, stageViews.figureGeometry.galStaticCenterU(sprite)];
                entry.warp.padding = Math.ceil(Math.abs(sprite.height) * 0.008) + 4;
            }
        }
        if (!(active && warp) && entry.warp) { entry.filters.set("warp", null); entry.warp.destroy(); entry.warp = null; }
        return out;
    }
    function tapTextureStatic(entry, now) {
        const swap = entry.tapTexture, sprite = entry.sprite;
        if (!swap || !sprite) return;
        const base = entry.baseTexture, fits = base && swap.texture.width === base.width && swap.texture.height === base.height;
        if (now < swap.until && fits && !entry.figure.speaking && entry.src === swap.src) {
            sprite.texture = swap.texture; sprite.children.forEach(child => { child.renderable = false; }); return;
        }
        if (sprite.texture === swap.texture) sprite.texture = base;
        sprite.children.forEach(child => { child.renderable = true; });
        entry.tapTexture = null;
    }
    function spineAnimation(entry, figure) {
        const swap = entry.tapAnimation;
        if (!swap) return figure.animation;
        if (state.clock < swap.until && !figure.speaking && figure.animation === swap.base) return swap.animation;
        entry.tapAnimation = null;
        return figure.animation;
    }
    function releaseTapStills(entry) {
        for (const pending of (entry.tapStills || new Map()).values()) pending.then(still => { if (still) { still.texture.destroy(true); still.pin.release(); } }, () => {});
        entry.tapStills = null; entry.tapTexture = null;
    }
    function tapStill(entry, descriptor, acquire) {
        if (!entry.tapStills) entry.tapStills = new Map();
        let pending = entry.tapStills.get(descriptor.identity);
        if (!pending) {
            pending = Promise.resolve(acquire(descriptor)).then(async pin => {
                try {
                    const image = new Image(); image.src = pin.handle.url; await image.decode();
                    if (entry.dead) { pin.release(); return null; }
                    return { pin, texture: PIXI.Texture.from(image) };
                } catch (error) { pin.release(); throw error; }
            });
            pending.catch(() => { if (entry.tapStills && entry.tapStills.get(descriptor.identity) === pending) entry.tapStills.delete(descriptor.identity); });
            entry.tapStills.set(descriptor.identity, pending);
        }
        return pending;
    }
    function reactToTap(entry, hit, now, desc) {
        if (!state.tap) state.tap = stageViews.figureTap.galTapState();
        const plan = stageViews.figureTap.galTapPlan(state.tap, entry, hit.region, now);
        entry.tapReaction = { start: now, region: hit.region, kind: plan.kind, side: hit.side };
        if (!plan.full) return;
        const figure = entry.figure, emote = stageViews.figureTap.GAL_TAP_EMOTES[plan.kind];
        if (emote) state.debugEffects.push({ op: "emote", id: figure.alias, value: emote, color: figure.color || "", nonce: "tap:" + (++state.tap.serial) });
        if (figure.speaking) return;
        const reaction = figure.reactions && figure.reactions[stageViews.figureTap.GAL_TAP_EMOTION[plan.kind]] || {};
        if (renderers.has(entry.kind)) {
            if(entry.model || entry.sprite)renderers.get(entry.kind).react(entry,reaction,hit,plan);
        } else if (entry.kind === "static" && reaction.still && typeof desc.tapMedia === "function") {
            const src = entry.src; entry.tapStillError = null;
            tapStill(entry, reaction.still, desc.tapMedia).then(still => {
                if (still && !entry.dead && entry.src === src && entry.tapReaction && entry.tapReaction.start === now) entry.tapTexture = { texture: still.texture, src, until: state.clock + stageViews.figureIdle.FIGURE_LIFE.stillMs };
            }, error => { entry.tapStillError = String(error && error.code || error && error.message || error); console.warn("[fork-gal-scene] tap still unavailable", error); });
        }
    }
    function figureAt(clientX, clientY) {
        const rect = app.view.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const point = new PIXI.Point((clientX - rect.left) * app.screen.width / rect.width, (clientY - rect.top) * app.screen.height / rect.height);
        const entries = Array.from(state.figures.values()).filter(entry => !entry.leaving && entry.started && entry.container.visible && entry.alpha.v > 0.5)
            .sort((a, b) => b.container.zIndex - a.container.zIndex || figuresBox.getChildIndex(b.container) - figuresBox.getChildIndex(a.container));
        for (const entry of entries) {
            let hit = null;
            try { hit = renderers.has(entry.kind) ? renderers.get(entry.kind).hit(entry,point) : entry.kind === "static" ? stageViews.figureTap.galTapHitStatic(entry.sprite, point) : null; }
            catch (error) { console.warn("[fork-gal-scene] tap hit test failed", error); }
            if (hit) return { entry, hit };
        }
        return null;
    }
    const tapTracker = stageViews.figureTap.galTapTracker(), tapArm = stageViews.figureTap.galTapArmState();
    function onStagePointer(event) { stageViews.figureTap.galTapPointer(tapTracker, event); }
    function onStageTap(event) {
        const bare = stageViews.figureTap.galTapBareTarget(event.target, app.view, host);
        if (bare && stageViews.figureTap.galTapGesture(tapTracker)) { tapTracker.down = null; tapArm.first = null; event.stopPropagation(); return; }
        const desc = state.desc, deliberate = stageViews.figureTap.galTapDeliberate(tapTracker, event), at = event.timeStamp, x = event.clientX, y = event.clientY;
        const eligible = deliberate && bare && figureLifeOn(desc) && typeof desc.tapGate === "function" && desc.tapGate() && figuresBox.visible && world.visible && !desc.hideFigures && !desc.figuresAway;
        if (!eligible) { tapArm.first = null; return; }
        wake();
        const found = stageViews.figureTap.galTapNeedsHit(tapArm, x, y, at) ? figureAt(x, y) : undefined;
        const plan = stageViews.figureTap.galTapArm(tapArm, found === undefined ? undefined : found && found.entry.key, x, y, at);
        if (!plan.claim) {
            const first = tapArm.first;
            if (first && first.key === undefined) setTimeout(() => { if (tapArm.first === first && !state.destroyed) { const hit = figureAt(x, y); first.key = hit ? hit.entry.key : null; } }, 0);
            return;
        }
        event.stopPropagation();
        reactToTap(found.entry, found.hit, state.clock, desc);
        state.lastTap = { key: found.entry.key, region: found.hit.region, kind: found.entry.tapReaction.kind, armed: plan.armed, pointer: event.pointerType || "" };
    }
    function tickFigures(desc, now, dt, W, H) {
        const sceneFrame = figureSceneFrame(state.figureScale, now);
        state.figureScale = sceneFrame.state;
        const fit = sceneLayout.fit(now), ruled = fit.ruler != null;
        const framing = { sceneHMax: ruled ? fit.ruler : fit.drawn ? fit.sceneH : sceneFrame.hMax, sceneGroundRatio: ruled ? 1 : fit.drawn ? fit.sceneG : sceneFrame.groundRatio,
            groundHMax: ruled ? fit.ruler : fit.drawn ? fit.sceneH : state.figureScale?.to, groundRatio: ruled ? 1 : fit.drawn ? fit.sceneG : state.figureScale?.groundTo,
            occluderTop: faceEnvironment(desc, W, H).occluderTop, fit: fit.fit, fitDrop: fit.drop, fitTop: fit.top, spread: fit.spread };
        const reducedHop = galHopReduced(quality), dofTarget = desc.dof ? entryOf(desc.dof) : null;
        const tickEntry = entry => {
            const figure = entry.figure, renderer = renderers.get(entry.kind);
            if(renderer)renderer.load(entry);
            if(!(entry.model || entry.sprite)){if(entry.leaving)destroyFigure(entry);return;}
            if (!entry.started && !backgrounds.layers.length) return;
            if (!entry.started && desc.lateFade && !entry.swap && figure.enter === "none") galFigureInit(entry, { ...figure, enter: "soft" });
            const closeOn = state.camera.closeOn;
            entry.cropped = Boolean(closeOn && figure.alias !== closeOn && !entry.leaving && galCropHidden(entry.restBody, state.camera.goal, W, H));
            galFigureStep(entry, figure, now, dt);
            const stepTo = figure.focus && !entry.leaving ? 1 : 0;
            entry.step ||= galSpringValue(stepTo);
            if (desc.snap || desc.skipping || desc.reducedMotion) { entry.step.v = stepTo; entry.step.d = 0; }
            else galSpring(entry.step, stepTo, 9, dt);
            if (desc.shot && figure.alias === desc.shot.alias && figure.visible !== false && !entry.leaving) entry.alpha.v = 1;
            if (entry.leaving && (galFigureGone(entry) || now - entry.leavingSince > 2500)) { destroyFigure(entry); return; }
            entry.container.position.set(0, 0); entry.container.scale.set(1);
            const alpha = entry.alpha.v, shade = entry.shade.v;
            entry.container.visible = alpha > 0.003;
            entry.container.zIndex = entry.leaving ? 0 : figure.close ? 3 : figure.focus || figure.speaking && !figure.dim ? 2 : 1;
            const look = tickFigureLook(entry, desc, now, dt, dofTarget), grade = backgrounds.grade;
            const key = shade.toFixed(3) + ":" + alpha.toFixed(3) + ":" + look.glow.toFixed(3) + ":" + look.shadow.toFixed(3) + ":" + grade.version + ":" + entry.cx.v.toFixed(2);
            if (entry.shadeKey !== key) {
                entry.shadeKey = key;
                entry.light = stageViews.figureLight.at(grade.light, entry.cx.v);
                entry.appearance.setShade(galFigureMatrix(shade, alpha, look.glow, look.shadow, grade.current), entry.light);
            }
            if(renderer){ renderer.tick(entry,figure,desc,{now,dt,W,H,framing,reducedHop}); if(!renderer.spriteBased)return; }
            else {
                const videoTalks = Boolean(entry.videoShown && entry.video?.talks());
                if (!layeredSpriteTickScene(entry, textures, PIXI, !desc.skipping && figure.speaking && !videoTalks)) entry.sprite.texture = entry.baseTexture;
                tickBlink(entry); tapTextureStatic(entry, now); tickFigureVideo(entry, figure, desc, dt * 1000);
            }
            const pose=entry.pose.update({sprite:entry.sprite,fading:entry.fading,now,reduced:reducedHop,
                command:figure.act,idle:staticIdle(entry,desc,dt,now),framing,W,H,x:entry.cx.v,flip:entry.flip.v,lift:entry.lift.v,size:figure.size,ground:figure.ground});
            if(pose){
                entry.restHead=pose.restHead;entry.restBody=pose.restBody;entry.localHead=pose.localHead;
                if(pose.resolved)entry.figureResolved=pose.resolved;
                entry.fading=pose.remaining;
                for(const item of pose.retired){item.video?.destroy();item.asset.destroy();state.lastPrune=0;}
            }
            tickContactShadow(entry,H);
        };
        state.figures.forEach(tickEntry);
        if (!desc.callView?.frozen) state.offstage.forEach(tickEntry);
        galSyncFaceOrientation(stageHost, state.figures);
        return dofTarget;
    }

    function faceEnvironment(desc, W, H) {
        const theme = stageHost?.dataset.theme || "classic", key = [W, H, !!desc.film, theme, stageHost?.dataset.fkSkin, stageHost?.dataset.fkSkinLayout].join(":");
        if (state.faceEnvironment?.key === key) return state.faceEnvironment;
        const box = stageHost?.querySelector(".fork-gal-box");
        let normalTop = H * 0.72, reserveTop = null;
        const rise = box ? parseFloat(getComputedStyle(box).getPropertyValue("--gal-box-safe-rise")) || 0 : 0;
        if (box) {
            const probe = document.createElement("i");
            probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;width:var(--gal-box-normal-bottom);height:var(--gal-box-normal-height)";
            box.appendChild(probe);
            const rect = probe.getBoundingClientRect(), outer = stageHost.getBoundingClientRect();
            const k = outer.width > 0 && Math.abs(outer.width - stageHost.offsetWidth) >= 1 ? stageHost.offsetWidth / outer.width : 1;
            if (rect.height > 0) normalTop = H - (rect.height + rect.width) * k;
            probe.remove();
            reserveTop = galChoiceReserveTop(stageHost, k);
        }
        const header = stageHost?.querySelector(".fork-gal-topbar")?.offsetHeight || 52, frame = galVisibleFrame(W, H, desc.film ? 1 : 0, header);
        faceBoxObserver?.disconnect();
        if (box) faceBoxObserver?.observe(box);
        const occluderTop = desc.film ? frame.bottom - rise : normalTop - rise;
        return state.faceEnvironment = { key, rise, box, boxDirty: true,
            top: frame.top + H * 0.02, occluderTop, layoutTop: normalTop - rise, closeBottom: reserveTop == null ? occluderTop : Math.min(occluderTop, reserveTop) };
    }
    function tickFaceRest(desc, now, W, H) {
        const env = faceEnvironment(desc, W, H), closeShot = desc.camera?.shot === "close", castFit = sceneLayout.target;
        const layoutKey = [state.figureScale?.scene, state.figureScale?.rescales, env.key, closeShot, castFit.fit, castFit.drop, castFit.top, castFit.ruler, castFit.spread, castFit.drawn && castFit.sceneH, castFit.drawn && castFit.sceneG].join(":");
        const ruled = castFit.ruler != null;
        state.figures.forEach(entry => {
            if (!entry.restHead) return;
            const input = entry.figureSizing || entry.sprite?.figureInput, key = [layoutKey, input?.source || entry.figure.url || entry.figure.modelId, entry.figure.close || false].join(":");
            const supportY = entry.figureResolved?.support?.y ?? H * (1 - (entry.figure.ground || 0)), old = entry.faceRest;
            let lockHead = entry.restHead, lockSupportY = supportY, lockBody = entry.figureResolved?.restBounds || (entry.restBody && { top: entry.restBody.y, bottom: entry.restBody.y + entry.restBody.height });
            if (old?.key !== key && entry.figureResolved?.mode === "physical") {
                const target = resolveFigureSizing({ ...input, canvas: input?.metrics?.canvas, W, H, stageX: W * entry.cx.v, sceneHMax: ruled ? castFit.ruler : castFit.drawn ? castFit.sceneH : state.figureScale?.to,
                    sceneGroundRatio: ruled ? 1 : castFit.drawn ? castFit.sceneG : state.figureScale?.groundTo, occluderTop: env.occluderTop, fit: castFit.fit, fitDrop: castFit.drop, fitTop: castFit.top, spread: castFit.spread });
                if (target.restHead) { lockHead = target.restHead; lockSupportY = target.support.y; lockBody = target.restBounds; }
            }
            entry.faceRest = galFaceRestUpdate(old, key, lockHead, lockSupportY, env.top, env.occluderTop, H, now,
                !old || old.scene !== state.figureScale?.scene, (castFit.ruler != null ? castFit.shrunk : castFit.fit < 1 || castFit.framed) ? null : !closeShot && !entry.figure.close ? lockBody : null);
            entry.faceRest.scene = state.figureScale?.scene;
            if (old !== entry.faceRest && entry.faceRest.to.warning) console.warn("[fork-gal-scene] face-visibility-shrink", entry.figure.alias, entry.faceRest.to);
            const rest = galFaceRestFrame(entry.faceRest, now), x = W * entry.cx.v;
            const step = stageFocusStep(entry.step?.v || 0, galBodyActAt), scale = rest.scale * step.zoom;
            const drop = entry.restBody ? step.dy * entry.restBody.height : 0;
            entry.container.scale.set(scale);
            entry.container.position.set(x * (1 - scale), supportY * (1 - scale) - rest.lift + drop);
            const pointX = v => x + (v - x) * scale, pointY = v => supportY + (v - supportY) * scale - rest.lift + drop;
            const head = entry.restHead, body = entry.restBody;
            entry.restHead = { ...head, x: pointX(head.x), top: pointY(head.top), chin: pointY(head.chin), width: head.width * scale };
            if (body) entry.restBody = { x: pointX(body.x), y: pointY(body.y), width: body.width * scale, height: body.height * scale };
            entry.faceRestCurrent = rest;
        });
    }
    function clampHeadOf(entry) {
        if (!entry.model || !entry.clampLocalHead) return headOf(entry, false, true);
        const head = entry.clampLocalHead, left = head.x - head.width / 2, right = head.x + head.width / 2;
        const matrix = galDisplayMatrix(entry.model, emotesBox, { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });
        return galMeshHead([[left, head.top, right, head.top, left, head.chin, right, head.chin]], matrix, Math.atan2(-matrix.c, matrix.d));
    }
    function tickFaceClamp(dt, W, H, frame) {
        const env = state.faceEnvironment;
        if (env.boxDirty) {
            const style = env.box && getComputedStyle(env.box);
            const boxTop = H - parseFloat(style?.bottom) - parseFloat(style?.height) - env.rise;
            env.boxTop = Number.isFinite(boxTop) ? Math.max(env.layoutTop, boxTop) : env.occluderTop;
            env.boxDirty = false;
        }
        const camera = { ...state.camera.safe, shakeY: world.position.y - state.camera.safe.ay * H };
        const occluderTop = Math.min(env.boxTop + Math.min(0, camera.shakeY), frame.bottom);
        state.faceOccluderTop = occluderTop;
        state.figures.forEach(entry => {
            if (!entry.restHead || !entry.container.visible) return;
            const head = clampHeadOf(entry);
            if (!head) return;
            const clamp = galFaceClamp(head, camera, W, H, occluderTop, entry.faceClamp?.lift || 0, dt);
            entry.faceClampActivations = (entry.faceClampActivations || 0) + (clamp.active && !entry.faceClamp?.active ? 1 : 0);
            entry.faceClamp = clamp; entry.container.y -= clamp.lift;
        });
    }
    function tickShot(desc, W, H) {
        const spec = desc.shot && !desc.hideFigures ? desc.shot : null;
        if (!spec) return;
        const frame = galShotFrame(spec, W, H), entry = entryOf(spec.alias), head = entry && entry.localHead, shake = effects.shakeOffset(state.clock);
        world.pivot.set(W / 2, H / 2); world.position.set(W / 2 + shake.x, H / 2 + shake.y);
        world.scale.set(frame.zoom); world.rotation = frame.rotation;
        state.figures.forEach(other => { if (other !== entry) other.container.visible = false; });
        if (!head) return;
        const k = frame.head.height / galFramedHead(Math.max(1, head.chin - head.top), sceneLayout.layout?.head);
        entry.container.scale.set(k);
        entry.container.position.set(frame.head.x - head.x * k, frame.head.top - head.top * k);
    }
    function syncOffstage(views) {
        const wanted = new Map(views.filter(view => view.figure).map(view => [view.figure.key, view.figure]));
        state.offstage.forEach((entry, key) => {
            if (wanted.has(key)) return;
            if (entry.next) destroyFigure(entry.next);
            destroyFigure(entry); state.offstage.delete(key);
        });
        const load = entry => {
            if(renderers.has(entry.kind)){entry.url=entry.figure.url || "";renderers.get(entry.kind).load(entry);return;}
            showStatic(entry, entry.figure.src);
            const key = (entry.figure.spriteBundle?.revision || "") + "|" + (entry.figure.blinkBundle?.key || "");
            if (entry.preloadCall === key) return;
            entry.preloadCall = key;
            layeredSpriteUrls(entry.figure.spriteBundle).concat(stageViews.figureBlink.urls(entry.figure.blinkBundle)).forEach(url => loadTexture(url).catch(error => console.warn("[fork-gal-scene] call figure layer failed", url, error)));
        };
        const create = figure => { const entry = addFigure(figure, false); entry.swap = false; offstageBox.addChild(entry.container); galFigureInit(entry, figure); return entry; };
        wanted.forEach((figure, key) => {
            let entry = state.offstage.get(key);
            if (entry && entry.identity !== figure.identity) {
                if (entry.next && entry.next.identity !== figure.identity) { destroyFigure(entry.next); entry.next = null; }
                entry.next ||= create(figure); entry.next.figure = figure; load(entry.next);
                if (entry.next.model || entry.next.sprite) { const next = entry.next; entry.next = null; destroyFigure(entry); state.offstage.set(key, next); }
                else entry.figure = { ...entry.figure, speaking: figure.speaking, audio: figure.audio };
                return;
            }
            if (!entry) { entry = create(figure); state.offstage.set(key, entry); }
            if (!entry.model && !entry.loading) entry.url = figure.url || "";
            entry.figure = figure; load(entry);
        });
    }
    function tickCallView(desc,dt,W,H) {
        const spec=desc.callView || null;
        syncOffstage(spec ? spec.views : []);
        const subjects=new Map([...state.offstage].map(([key,entry])=>[key,{container:entry.container,head:entry.localHead}]));
        const layers=backgrounds.layers;
        call.tick({spec,dt,W,H,reducedMotion:desc.reducedMotion,background:layers[layers.length-1]?.texture,subjects});
        state.callCovers=call.covers;
        if(call.covers)bust.sprite.visible=false;
    }
    function tickBust(desc, now, W, H) {
        const spec=desc.bust && W>640 && !desc.hideFigures && !desc.shot ? desc.bust : null;
        const entry=spec && !spec.still && entryOf(spec.alias);
        bust.tick({spec,subject:entry ? {container:entry.container,head:entry.localHead} : null,acquire:desc.tapMedia,
            now,W,H,instant:desc.snap || desc.skipping || desc.reducedMotion,rulerHead:sceneLayout.layout?.head});
    }
    function tickEffects(desc, now) {
        (desc.effects || []).concat(state.debugEffects).forEach(effect => {
            if (!effect || effect.nonce == null || state.seen.has(effect.nonce)) return;
            state.seen.add(effect.nonce);
            const played = effects.trigger(effect, now, desc.effectTables);
            if (!played && String(effect.nonce).startsWith("debug:") && effect.op === "emote") onDebug(effect);
        });
        if (state.seen.size > 400) state.seen = new Set(Array.from(state.seen).slice(-200));
    }
    function closeHeadOf(alias, W, H) {
        const entry = entryOf(alias), rest = entry && headOf(entry, true);
        if (!rest) return null;
        const key = alias + ":" + W + ":" + H;
        if (closeHead?.key !== key) {
            const exact = headOf(entry, false, true), shift = (entry.headroom || 0) - (entry.faceClamp?.lift || 0);
            if (!exact) return rest;
            closeHead = { key, below: Math.max(0, exact.chin - shift - rest.chin) };
        }
        return { ...rest, chin: rest.chin + closeHead.below };
    }
    function tickCamera(desc, now, W, H, frame) {
        const spec=desc.camera||{},head=spec.shot==='close'?closeHeadOf(spec.target,W,H):null;
        const framing=head?galCloseFrame(head,frame,state.faceEnvironment.closeBottom,W,H,sceneLayout.layout?.head):null;
        const camera=state.camera=cameraMotion.step({spec,framing,hasTarget:!!head,frame,W,H,now,skipping:desc.skipping,snap:desc.snap,kick:effects.zoomKick(now)});
        const reported=camera.key+'|'+W+'|'+H,r3=v=>Math.round(v*1000)/1000;
        if(reported!==state.cameraReported){state.cameraReported=reported;state.cameraReport={zoom:r3(camera.goal.zoom),fx:r3(camera.goal.fx),ax:r3(camera.goal.ax)};reportLayout();}
        const safe=camera.safe,shake=effects.shakeOffset(now);
        world.pivot.set(safe.fx * W, safe.fy * H); world.position.set(safe.ax * W + shake.x, safe.ay * H + shake.y);
        backdrop.position.set((shake.bx || 0) / safe.zoom, (shake.by || 0) / safe.zoom);
        world.scale.set(safe.zoom); world.rotation = safe.rotation;
    }
    function applyQuality(next) {
        tier = galTier(next); quality = tier === "saver" ? "low" : "high"; handheld = isHandheld();
        const resolution = galResolution(tier, undefined, handheld);
        app.ticker.maxFPS = galFrameRate(tier, true, refreshRate, stageReading.get().frameCap, handheld);
        if (app.renderer.resolution !== resolution) { app.renderer.resolution = resolution; app.resize(); }
        const all = [].concat(...Object.values(filters).map(chain => chain.all()));
        state.figures.forEach(entry => all.push(...entry.filters.all()));
        backgrounds.layers.forEach(layer => { if (layer.correction) all.push(layer.correction); });
        all.forEach(tune);
    }
    function tick() {
        if (state.destroyed || !state.desc) return;
        state.clock += app.ticker.deltaMS * state.timeScale;
        const now = state.clock, dt = Math.min(0.25, app.ticker.deltaMS * state.timeScale / 1000), real = performance.now();
        state.frames.push(real);
        while (state.frames.length && state.frames[0] < real - 1000) state.frames.shift();
        const desc = describe();
        if (desc.holding) { world.visible = overlay.visible = bust.sprite.visible = false; return; }
        const newVisit = desc.snap && desc.visit !== state.visit;
        if (newVisit) { state.visit = desc.visit; state.camera = cameraMotion.reset(); }
        const W = app.screen.width, H = app.screen.height;
        if (galTier(desc.quality) !== tier) applyQuality(desc.quality);
        for(const renderer of renderers.values())renderer.set(desc);
        const shadeTarget = desc.figuresAway ? 1 : 0, shadeMs = desc.reducedMotion ? 120 : 280;
        state.phoneShade = desc.snap || desc.skipping || state.phoneShade === undefined || state.phoneShade === shadeTarget ? shadeTarget : shadeTarget > state.phoneShade ? Math.min(1, state.phoneShade + dt * 1000 / shadeMs) : Math.max(0, state.phoneShade - dt * 1000 / shadeMs);
        const shade = state.phoneShade * state.phoneShade * (3 - 2 * state.phoneShade);
        phoneShade.alpha = 0.42 * shade; phoneShade.visible = shade > 0.001; phoneShade.width = W; phoneShade.height = H;
        figuresBox.alpha = state.figureCutAlpha ?? 1; emotesBox.alpha = 1;
        figuresBox.visible = emotesBox.visible = !desc.hideFigures && desc.figureMode !== "none";
        syncFigures(desc, now, W, H);
        if (newVisit) state.figures.forEach(entry => {
            if (entry.leaving || entry.figure.visible === false && !entry.figure.parked) destroyFigure(entry);
            else galFigureInit(entry, { ...entry.figure, enter: "none" });
        });
        tickBackdrop(now); tickEffects(desc, now);
        const wantedFilm = desc.film ? 1 : 0;
        if (!state.frameBlend) state.frameBlend = { from: wantedFilm, to: wantedFilm, start: real, value: wantedFilm };
        const blend = state.frameBlend;
        if (blend.to !== wantedFilm) { blend.from = blend.value; blend.to = wantedFilm; blend.start = real; }
        blend.value = galFrameMix(blend.from, blend.to, real - blend.start);
        const visibleFrame = galVisibleFrame(W, H, blend.value);
        state.visibleFrame = visibleFrame;
        const dofTarget = tickFigures(desc, now, dt, W, H);
        tickFaceRest(desc, now, W, H); tickCamera(desc, now, W, H, visibleFrame);
        state.figures.forEach(entry => {
            if (!entry.restHead || !entry.container.visible) return;
            const target = galHeadroomShift(entry.restHead, state.camera.safe, visibleFrame, W, H);
            entry.headroom = Math.max(target, (entry.headroom || 0) + (target - (entry.headroom || 0)) * (1 - Math.exp(-12 * dt)));
            entry.container.y += entry.headroom;
        });
        tickFaceClamp(dt, W, H, visibleFrame); tickShot(desc, W, H);
        if (desc.figureMode !== "none" && !desc.shot) sampleBodies(W, H);
        tickBust(desc, now, W, H); thinking.tick(desc, dt, W, H); tickCallView(desc, dt, W, H);
        galSpring(state.dof, dofTarget && tier === "high" ? 1 : 0, 6, dt);
        effects.tick(desc, now, dt, state.dof.v);
        world.visible = overlay.visible = !state.callCovers;
        if (options.onUi) options.onUi(effects.ui(backgrounds.grade.ui || backgrounds.grade.current));
        if (options.onBackdrop && !backgrounds.pending && backgrounds.layers.length <= 1) options.onBackdrop(desc.presentationRevision);
        if (options.onPresented && !backgrounds.pending && backgrounds.layers.length <= 1 &&
            Array.from(state.figures.values()).every(entry => !entry.leaving && !entry.replacement && !entry.pendingSrc && !entry.fading.length && (entry.model || entry.sprite))) options.onPresented(desc.presentationRevision);
        cover.width = W; cover.height = H;
        if (now - state.lastPrune > 1500) { state.lastPrune = now; pruneTextures(); }
        const preload = desc.preload || [];
        if (preload.join("\n") !== state.preloadKey) { state.preloadKey = preload.join("\n"); preload.slice(0, 8).forEach(url => loadTexture(url)); }
    }
    // A broken renderer stops until explicitly reloaded; it never retries every frame.
    let releaseForeground = () => {};
    function failFrame(error) {
        if(state.destroyed || state.tickError)return;
        state.tickError=String(error && error.stack || error);
        for(const stop of [()=>app.ticker.stop(),()=>releaseForeground(),()=>{if(state.pump){state.pump.stop=true;state.pump.off();state.pump=null;}}]){
            try{stop();}catch(cleanup){console.warn('[fork-gal-scene] frame stop failed',cleanup);}
        }
        try{onError(String(error && error.message || error));}catch(report){console.warn('[fork-gal-scene] error report failed',report);}
        console.error('[fork-gal-scene] frame failed',error);
    }
    function frame() { if(state.destroyed || state.tickError)return;try { tick(); } catch (error) { failFrame(error); } }
    // Be deliberately conservative: only a settled, empty, neutral stage qualifies for the idle rate.
    function frameRate() {
        if (state.coverOn) return GAL_COVERED_FPS;
        const desc = describe(), plan = effects.looks.plan();
        const neutral = plan && !plan.grade && !plan.soften && !plan.frame && !plan.bloom && !plan.screen && !plan.film && !plan.backBlur && !plan.motes.length && !plan.vignette && !plan.haze && !plan.leaks.length && !plan.flare;
        const idle = !state.figures.size && !(desc.figures || []).length && !desc.animatedUi && !desc.thinking && !(thinking.alpha > 0) && !galWeathering(desc) && !(desc.effects || []).length && !state.debugEffects.length && !state.override && !state.preview && neutral && backgrounds.layers.length <= 1 && !backgrounds.pending && performance.now() - state.changedAt > 4000 && state.clock >= state.camera.start + state.camera.ms;
        state.unsettled = idle ? "" : unsettled(desc, plan);
        state.settled = !state.unsettled;
        return galFrameRate(tier, !idle, refreshRate, stageReading.get().frameCap, handheld, state.settled);
    }
    const galWeathering = desc => Boolean(desc.weather) && desc.weather !== "none";
    function unsettled(desc, plan) {
        if (performance.now() - state.changedAt < GAL_SETTLE_MS) return "changed";
        if (state.clock < state.camera.start + state.camera.ms) return "camera";
        if (galWeathering(desc)) return "weather";
        if ((desc.effects || []).length || state.debugEffects.length) return "effects";
        if (state.override || state.preview || desc.skipping) return "override";
        if (backgrounds.layers.length > 1 || backgrounds.pending) return "background";
        if (desc.thinking ? thinking.alpha < 1 : thinking.alpha > 0) return "thinking";
        if (plan && (plan.film || plan.motes.length || plan.screen)) return "look";
        for (const entry of state.figures.values()) {
            const figure = entry.figure;
            if (entry.leaving || entry.loading || entry.pendingSrc || entry.replacement || entry.fading.length || !(entry.model || entry.sprite)) return "figure:" + entry.key;
            if (entry.tapReaction && state.clock - entry.tapReaction.start < 2000) return "tap";
            if (entry.blink.active && entry.blink.phase() !== "open") return "blink";
            if (figure.speaking && figure.audio && !figure.audio.paused) return "voice";
            if (state.videoBlend > 0 && entry.videoShown) return "blend";
        }
        return "";
    }
    app.ticker.update = function (now) {
        if(state.destroyed || state.tickError)return;
        try{
            now = now == null ? performance.now() : now;
            const fps = frameRate(), timed = Boolean(state.settledTimer);
            if (!state.coverOn) setSettled(state.settled, fps);
            if (!timed && !galFrameDue(pace, now, fps)) return;
            if (timed) pace.last = pace.next = now;
            this.maxFPS = 0;
            try { tickerUpdate.call(this, now); } finally { this.maxFPS = fps; }
        }catch(error){failFrame(error);}
    };
    app.ticker.add(frame);
    releaseForeground = own(forkForeground.application(app), release => release());
    const renderUncovered = app.renderer.render;
    app.renderer.render = function (...args) { if (!state.coverOn) return renderUncovered.apply(this, args); };
    const restart = () => { app.ticker.lastTime = performance.now(); app.start(); };
    function setSettled(on, fps) {
        if (on && state.settledTimer && state.settledFps === fps || !on && !state.settledTimer) return;
        forkForeground.clearInterval(state.settledTimer); state.settledTimer = null;
        if (on) { app.stop(); state.settledFps = fps; state.settledTimer = forkForeground.setInterval(() => app.ticker.update(performance.now()), 1000 / fps); return; }
        if (!state.coverOn && forkForeground.isForeground()) restart(); else if (!state.coverOn) state.coverRestart = true;
    }
    const galSceneSignature = desc => JSON.stringify(desc, (key, value) => GAL_SIGNATURE_SKIP.has(key) || typeof value === "function" ? undefined : value);
    const wake = () => { state.changedAt = performance.now(); if (state.settledTimer) setSettled(false); };
    function setCovered(on) {
        if (on === Boolean(state.coverOn)) return;
        state.coverOn = on;
        if (on) { forkForeground.clearInterval(state.settledTimer); state.settledTimer = null; app.stop(); state.coverTimer = forkForeground.setInterval(() => app.ticker.update(performance.now()), 1000 / GAL_COVERED_FPS); return; }
        forkForeground.clearInterval(state.coverTimer); state.coverTimer = null;
        if (forkForeground.isForeground()) restart(); else state.coverRestart = true;
    }
    const releaseCoverForeground = own(forkForeground.subscribe(active => { if (active && state.coverRestart) { state.coverRestart = false; if (!state.coverOn) restart(); } }), release => release());
    const releaseResolution = own(galResolutionSubscribe(() => applyQuality(tier)), release => release());

    let debugNonce = 0;
    const round = (value, digits) => Math.round(value * Math.pow(10, digits)) / Math.pow(10, digits);
    const debug = {
        assetWarnings: () => assetDiagnostics(),
        override(patch) {
            const current = describe();
            state.override = patch ? Object.assign({}, patch, patch.light ? { lighting: stageApplyLight(stageLighting(current.lighting || current.light, registryOf().list), patch.light, registryOf().list) } : {}) : null;
            return describe();
        },
        looks: () => registryOf().list.map(({id,label,meaning,time,layer,source}) => ({id,label,meaning,time,layer,source})),
        preview(params) {
            state.preview = params ? { params, base: null } : null;
            state.override = params ? Object.assign({}, state.override, { light: "preview" }) : state.override && state.override.light === "preview" ? null : state.override;
            return describe().light;
        },
        trigger(op, value) {
            if (op === "title") { onDebug({ op: "title", value: String(value || "") }); return; }
            let effect = { op, value, nonce: "debug:" + (++debugNonce) };
            if (op === "emote" && value && typeof value === "object") effect = Object.assign({}, value, { op, nonce: effect.nonce });
            if (op === "emote" && !effect.color) { const entry = entryOf(effect.id); effect.color = entry && entry.figure.color || ""; }
            if (op === "beat" && effect.value === "shock" && !effect.id) { const speaker = Array.from(state.figures.values()).find(entry => entry.figure.speaking); if (speaker) effect.id = speaker.figure.alias; }
            state.debugEffects.push(effect);
            if (state.debugEffects.length > 20) state.debugEffects.shift();
        },
        transition(kind, url) { const base = state.desc && state.desc.background || {}; state.override = galSceneMerge(state.override || {}, { background: Object.assign({}, base, { url: url || base.url || "", transition: kind }) }); },
        error: () => state.tickError || "",
        probe() { let render = "ok", step = "ok"; try { app.render(); } catch (error) { render = String(error && error.stack || error); } try { tick(); } catch (error) { step = String(error && error.stack || error); } return { started: app.ticker.started, count: app.ticker.count, desc: Boolean(state.desc), render, step }; },
        videoBlend(share) { if (share !== undefined) state.videoBlend = Math.min(1, Math.max(0, Number(share) || 0)); return state.videoBlend; },
        fps: () => ({ measured: state.frames.length, ticker: Math.round(app.ticker.FPS * 10) / 10, maxFPS: app.ticker.maxFPS, resolution: app.renderer.resolution, quality, tier, settled: Boolean(state.settled), unsettled: state.unsettled || "" }),
        idlePhase: () => Array.from(state.figures.values()).map(entry => {
            const core = entry.model?.internalModel?.coreModel;
            const param = id => { const index = core.getParameterIndex(id); return index >= 0 && index < core.getParameterCount() ? round(core.getParameterValueByIndex(index), 3) : null; };
            return { key: entry.key, kind: entry.kind, jitter: entry.idle.jitter, breath: entry.idleBreath == null ? null : round(entry.idleBreath, 4),
                scaleY: entry.sprite ? round(entry.sprite.scale.y, 5) : null, rotation: entry.sprite ? round(entry.sprite.rotation * 180 / Math.PI, 4) : null, blink: entry.blink.active ? entry.blink.phase() : null,
                live2d: core ? { breath: param("ParamBreath"), angleX: param("ParamAngleX"), angleZ: param("ParamAngleZ"), bodyX: param("ParamBodyAngleX"), eyeL: param("ParamEyeLOpen") } : null };
        }),
        blinks: () => Array.from(state.figures.values()).filter(entry => entry.blink.active).map(entry => ({ key: entry.key, phase: entry.blink.phase(), rect: entry.figure.blinkBundle?.rect, half: entry.blink.hasHalf, allowed: blinkAllowed(entry) })),
        textures: () => ({ gpu: app.renderer.texture.managedTextures.length, cached: textures.size, layers: backgrounds.layers.length, cachedUrls: Array.from(textures.keys()), baseTextureCache: Object.keys(PIXI.utils.BaseTextureCache).length }),
        stats() {
            const safe = state.camera.safe || { zoom: 1, fx: 0.5, fy: 0.42, rotation: 0 };
            const shake = { x: round(world.position.x - (safe.ax || 0.5) * app.screen.width, 1), y: round(world.position.y - (safe.ay || 0.42) * app.screen.height, 1) };
            return { quality, grade: backgrounds.grade.name, look: effects.looks.stats(), camera: { shot: state.camera.key, zoom: round(safe.zoom, 3), fx: round(safe.fx, 3), fy: round(safe.fy, 3), rotation: round(safe.rotation * 180 / Math.PI, 2) },
                scale: round(world.scale.x, 3), shake, frame: state.visibleFrame, figureLayer: { visible: figuresBox.visible, alpha: round(figuresBox.alpha, 3) }, phoneShade: round(phoneShade.alpha, 3), call: { ...call.snapshot(), offstage: [...state.offstage.values()].map(entry => ({ key: entry.key, identity: entry.identity, ready: Boolean(entry.model || entry.sprite) })), covers: Boolean(state.callCovers), world: world.visible }, thinking: round(thinking.sprite.visible ? thinking.alpha : 0, 3), dof: round(state.dof.v, 2), effects: effects.stats(),
                layers: backgrounds.layers.map(layer => ({ url: layer.url, time: layer.time, transition: layer.plan ? layer.plan.kind : "", corrected: Boolean(layer.correction) })),
                figures: Array.from(state.figures.values()).map(entry => ({ key: entry.key, kind: entry.kind, leaving: entry.leaving, parked: Boolean(entry.figure.parked), ready: Boolean(entry.model || entry.sprite),
                    x: entry.started ? round(entry.cx.v, 3) : null, alpha: entry.started ? round(entry.alpha.v, 3) : null, shade: entry.started ? round(entry.shade.v, 2) : null,
                    glow: round(entry.appearance.snapshot().glow, 2), shadow: round(entry.appearance.snapshot().shadow, 2), blur: round(entry.appearance.snapshot().blur, 2), filters: entry.filters.all().length,
                    light: entry.light ? { strength: round(entry.light[11], 2), side: round(entry.light[9], 2), contact: Boolean(entry.contact?.visible) } : null,
                    ...(entry.spineFigure ? { spine: entry.spineFigure.debug() } : {}),
                    ...(entry.video ? { video: { ...entry.video.state(), shown: Boolean(entry.videoShown), entering: entry.video.entering(), fading: entry.fading.length, held: entry.fading.some(item => item.held) } } : {}),
                    life: { armed: round(entry.appearance.snapshot().armed, 2), warp: Boolean(entry.warp), tap: entry.tapReaction ? entry.tapReaction.kind : null, still: entry.tapTexture ? { size: [entry.tapTexture.texture.width, entry.tapTexture.texture.height], shown: Boolean(entry.sprite && entry.sprite.texture === entry.tapTexture.texture) } : entry.tapStills ? entry.tapStills.size : null, stillError: entry.tapStillError || null, reactions: Object.keys(entry.figure.reactions || {}) } })),
                lastTap: state.lastTap || null,
                filters: Object.fromEntries(Object.entries(filters).map(([name, chain]) => [name, chain.container.filters ? chain.container.filters.length : 0])) };
        },
        figureCalibration: () => Array.from(state.figures.values()).map(entry => {
            const sizing = entry.figureResolved || { mode: "legacy" }, warnings = [...(sizing.warnings || [])];
            if (entry.faceRest?.to.warning) warnings.push(entry.faceRest.to.warning);
            const clamp = entry.faceClamp, head = entry.restHead && headOf(entry, false, true);
            let screenChin = null;
            if (head) {
                const cy = (head.top + head.chin) / 2, c = Math.cos(head.rotation || 0), s = Math.sin(head.rotation || 0), ys = [];
                for (const x of [-head.width / 2, head.width / 2]) for (const y of [head.top - cy, head.chin - cy]) ys.push(world.toGlobal(new PIXI.Point(head.x + c * x - s * y, cy + s * x + c * y)).y);
                screenChin = Math.max(...ys);
            }
            return { key: entry.key, alias: entry.figure.alias, candidate: entry.figureCandidate || null, sizing: { ...sizing, warnings },
                restHead: entry.restHead, headroom: entry.headroom, occluderTop: state.faceOccluderTop,
                faceVisibility: { rest: entry.faceRestCurrent, target: entry.faceRest?.to, computations: entry.faceRest?.computations, clamp, activations: entry.faceClampActivations || 0, screenChin } };
        }),
        figureScale: () => ({ ...state.figureScale, hMax: figureSceneFrame(state.figureScale, state.clock).hMax }),
        figureLayout() { const layout = sceneLayout.layout; return layout && { W: layout.W, H: layout.H, count: layout.count, fit: layout.fit, drop: layout.drop, top: layout.top, framed: layout.framed, head: layout.head, x: layout.x, visible: layout.visible, current: sceneLayout.fit(state.clock) }; },
        figureWarnings: () => figureMixedWarning(Array.from(state.figures.values()).filter(e => !e.leaving && e.figure.visible !== false).map(e => e.figureResolved || { mode: "legacy" })),
        head: alias => headOf(alias),
        hitAt(clientX, clientY) { const found = figureAt(clientX, clientY); return found ? { key: found.entry.key, kind: found.entry.kind, region: found.hit.region } : null; },
        description: () => JSON.parse(JSON.stringify(describe(), (key, value) => key === "audio" ? (value ? "audio" : null) : value)),
        quality: value => stageQuality.set(value),
        slow(scale) { state.timeScale = Math.max(0.01, Math.min(4, Number(scale) || 1)); return state.timeScale; },
        pump(on) {
            if (state.pump) { state.pump.stop = true; state.pump.off(); state.pump = null; }
            if (!on) return false;
            const channel = new MessageChannel(), pump = { stop: false, last: 0 };
            state.pump = pump;
            channel.port1.onmessage = () => {
                if (pump.stop || state.destroyed || !forkForeground.isForeground()) return;
                const t = performance.now();
                if (forkForeground.isForeground() && document.hidden && t - pump.last >= 15) { pump.last = t; app.ticker.update(t); }
                channel.port2.postMessage(0);
            };
            pump.off = forkForeground.subscribe(active => { if (active) channel.port2.postMessage(0); });
            return true;
        }
    };
    function figureRects() {
        return galFigureRects(Array.from(state.figures.values(), entry => ({ id: entry.figure.alias, visible: figuresBox.visible && entry.container.visible,
            body: entry.restBody, head: entry.restHead, shift: entry.headroom })), state.camera.safe, app.screen.width, app.screen.height);
    }
    const stageHost = host.closest('.fork-gal-stage'), POINTER_TYPES = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
    const emptyThemeObserver = own(new MutationObserver(() => {
        const canvas = generated.empty.baseTexture.resource.source;
        stagePaintEmpty(canvas.getContext('2d'), canvas.width, canvas.height, stageEmptyPalette(host));
        generated.empty.baseTexture.update();
        state.changedAt = performance.now();
    }), value => value.disconnect());
    if (stageHost) {
        emptyThemeObserver.observe(stageHost, {attributes:true, attributeFilter:['data-theme']});
        for (const type of POINTER_TYPES) { stageHost.addEventListener(type, onStagePointer, { capture: true, passive: true }); own(type, value => stageHost.removeEventListener(value, onStagePointer, {capture:true})); }
        stageHost.addEventListener("click", onStageTap, true); own('click', value => stageHost.removeEventListener(value, onStageTap, true));
        galFigureSources.set(stageHost, figureRects); own(stageHost, root => { if (galFigureSources.get(root) === figureRects) galFigureSources.delete(root); });
    }
    const faceBoxObserver = typeof ResizeObserver === "function" ? own(new ResizeObserver(() => { if (state.faceEnvironment) state.faceEnvironment.boxDirty = true; }), value => value.disconnect()) : null;
    return {
        figureRects,
        debug,
        set(desc) {
            const was = state.desc?.covered === true;
            state.desc = desc;
            const signature = galSceneSignature(desc);
            if (signature !== state.signature) { state.signature = signature; wake(); }
            if (desc.covered && !was) state.coverSettle = forkForeground.setTimeout(() => { state.coverSettle = null; setCovered(true); }, GAL_COVER_SETTLE_MS);
            else if (!desc.covered && was) { forkForeground.clearTimeout(state.coverSettle); state.coverSettle = null; setCovered(false); }
        },
        reload() {
            state.figures.forEach(entry => { if (entry.failed && !entry.loading) entry.failed = false; });
            for(const renderer of renderers.values())renderer.reload();
            state.changedAt = performance.now();
        },
        destroy() {
            if(state.destroyed)return;
            state.destroyed = true;
            const errors=[];
            const clean=fn=>{try{fn();}catch(error){errors.push(error);}};
            clean(()=>app.ticker.stop());
            clean(releaseForeground);clean(releaseResolution);clean(releaseCoverForeground);
            clean(()=>{forkForeground.clearTimeout(state.coverSettle);forkForeground.clearInterval(state.coverTimer);forkForeground.clearInterval(state.settledTimer);});
            clean(()=>faceBoxObserver?.disconnect());clean(()=>emptyThemeObserver.disconnect());
            if(stageHost){
                for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])clean(()=>stageHost.removeEventListener(type,onStagePointer,{capture:true}));
                clean(()=>stageHost.removeEventListener('click',onStageTap,true));
                if(galFigureSources.get(stageHost)===figureRects)galFigureSources.delete(stageHost);
            }
            clean(()=>{if(state.pump){state.pump.stop=true;state.pump.off();state.pump=null;}});
            clean(()=>app.ticker.remove(frame));
            for(const dispose of [()=>effects.destroy(),()=>cast.dispose(),()=>sceneLayout.dispose()])clean(dispose);
            for(const entry of state.offstage.values()){if(entry.next)clean(()=>destroyFigure(entry.next));clean(()=>destroyFigure(entry));}
            for(const dispose of [()=>call.dispose(),()=>offstageBox.destroy(),()=>backgrounds.dispose(),()=>figureAssets.dispose(),()=>layered.dispose(),()=>textures.dispose(),()=>bust.dispose(),()=>thinking.dispose(),...[...renderers.values()].map(renderer=>()=>renderer.dispose()),()=>app.destroy(true,{children:true})])clean(dispose);
            for(const texture of Object.values(generated))clean(()=>texture.destroy(true));
            if(errors.length)throw new AggregateError(errors,'Stage scene cleanup failed');
        }
    };
}

function GalScene(props) {
    const h = React.createElement, host = React.useRef(null), scene = React.useRef(null), propsRef = React.useRef(props);
    const [error, setError] = React.useState(""), [canvasReady, setCanvasReady] = React.useState(false), [attempt, setAttempt] = React.useState(0);
    const firstCanvas = React.useRef(false), poster = React.useRef(null), reloads = React.useRef(props.reload || 0);
    const backgroundUrl = props.scene?.background?.url || '', startRenderer = props.start !== false;
    propsRef.current = props;
    if (scene.current) scene.current.set(props.scene);
    React.useEffect(() => {
        if (firstCanvas.current) return;
        let live = true;
        const ready = poster.current ? poster.current.decode() : Promise.resolve();
        ready.then(() => { if (live) propsRef.current.onBackdrop?.(propsRef.current.scene.presentationRevision); }, () => {});
        return () => { live = false; };
    }, [backgroundUrl, props.scene?.presentationRevision]);
    React.useEffect(() => {
        if ((props.reload || 0) === reloads.current) return;
        reloads.current = props.reload || 0; setError('');
        if (scene.current) scene.current.reload(); else setAttempt(n => n + 1);
    }, [props.reload]);
    React.useEffect(() => {
        if (!startRenderer) return;
        let live = true;
        loadPixiRuntime().then(() => {
            if (disposed || !live || !host.current) return;
            try {
                scene.current = create(host.current, { quality: propsRef.current.scene?.quality, handheld: stageViews.device.handheld,
                    onError: message => { if (live) setError(message); },
                    onDebug: effect => { if (live) propsRef.current.onDebug?.(effect); },
                    onUi: frame => { if (live) propsRef.current.onUi?.(frame); },
                    onPresented: revision => { if (live) propsRef.current.onPresented?.(revision); },
                    onBackdrop: revision => { if (live) {
                        propsRef.current.onBackdrop?.(revision);
                        if (!firstCanvas.current && propsRef.current.scene.background?.url) { firstCanvas.current = true; setCanvasReady(true); }
                    } },
                    onLayout: layout => { if (live) propsRef.current.onLayout?.(layout); } });
                scene.current.set(propsRef.current.scene);
                window.forkGalDebug = scene.current.debug;
            } catch (err) { setError(String(err && err.message || err)); }
        }, err => { if (live) setError(String(err && err.message || err)); });
        return () => {
            live = false;
            if (scene.current) {
                if (window.forkGalDebug === scene.current.debug) delete window.forkGalDebug;
                const previous=scene.current;scene.current=null;
                try{previous.destroy();}catch(error){console.warn('[fork-gal-scene] cleanup failed',error);}
            }
        };
    }, [startRenderer, attempt]);
    const errorHandler = props.onError;
    React.useEffect(() => { if (errorHandler) errorHandler(error); }, [error, errorHandler]);
    return h("div", { className: "fork-gal-scene", ref: host, "aria-hidden": true, 'data-canvas-ready':canvasReady || undefined },
        !canvasReady && backgroundUrl ? h('img', {className:'fork-gal-entry-backdrop',ref:poster,src:backgroundUrl,alt:''}) : null,
        error && !errorHandler ? h("p", { className: "fork-live2d-error", role: "alert" }, error) : null);
}

return {Scene:GalScene,create,figureRenderers:{register:registerFigureRenderer},rects:root=>galFigureSources.get(root)?.() || [],dispose(){
    if(disposed)return;disposed=true;figureRenderers.clear();const errors=[];
    for(const instance of [...instances])try{instance.destroy();}catch(error){errors.push(error);}
    if(errors.length)throw new AggregateError(errors,'Stage scene scope cleanup failed');
}};
}
function stageFocusStep(k, bodyActAt) {
    if (!k) return { zoom: 1, dy: 0 };
    const peak = bodyActAt("lean", 0.5);
    return { zoom: 1 + (peak.zoom - 1) * k, dy: peak.dy * k };
}
if(typeof module!=='undefined'&&typeof window==='undefined')module.exports={createStageScene,createStageLayeredFigures,stageFocusStep};
