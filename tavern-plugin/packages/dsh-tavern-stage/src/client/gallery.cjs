function createStageGallery({React, window, document, ResizeObserver, IntersectionObserver, AbortController, clock:forkForeground, owner:getOwner, consumer:createCgConsumer, paint:cgPaintFrame, revision:usePackRevision, rpc, Spinner, EmptyState, openLibrary}) {
let disposed = false;
const cleanups = new Set();
function useEffect(setup, deps) {
    React.useEffect(() => {
        if (disposed) return;
        const cleanup = setup();
        if (typeof cleanup !== 'function') return;
        let active = true;
        const release = () => {
            if (!active) return;
            active = false;
            cleanups.delete(release);
            cleanup();
        };
        cleanups.add(release);
        return release;
    }, deps);
}
function clean(actions) {
    const errors = [];
    for (const action of actions) { try { action(); } catch (error) { errors.push(error); } }
    if (errors.length) throw new AggregateError(errors, 'Stage gallery cleanup failed');
}
// 回想's line icons (24-unit grid, stroked by CSS).
const ICON = {
    edit:['M4 20h4L19 9l-4-4L4 16z','M13.5 6.5l4 4'],
    remove:['M4 7h16','M9 7V4.5h6V7','M6.5 7l1 13h9l1-13','M10 11v5.5M14 11v5.5'],
    close:['M6 6l12 12M18 6L6 18'],
    prev:['M15 5l-7 7 7 7'],
    next:['M9 5l7 7-7 7'],
    full:['M4 5.5h16v13H4z','M4 15.5l4.5-4.5 4 4 2.5-2.5 5 5'],
    zoom:['M10.5 4.5a6 6 0 1 0 0 12a6 6 0 1 0 0-12z','M15 15l5 5','M8 10.5h5M10.5 8v5'],
    lock:['M6.5 11h11v9h-11z','M9 11V8.5a3 3 0 0 1 6 0V11'],
    warn:['M12 4.5l8.5 15h-17z','M12 10v4.5','M12 17.3v.2'],
    check:['M5 12.5l4.5 4.5L19 7.5'],
    // 新的在前: the long bar on top; 旧的在前 turns it upside down (CSS).
    sort:['M4 6h16','M4 12h11','M4 18h6'],
};
const icon = name => React.createElement('svg',{className:'fork-cg-icon',viewBox:'0 0 24 24','aria-hidden':true},ICON[name].map((d,i)=>React.createElement('path',{key:i,d})));
// a glass icon button over the picture; its name is the hover tip.
const round = (k,label,onClick,props) => React.createElement('button',{type:'button',className:'fork-cg-round','data-k':k,'aria-label':label,'data-tip':label,onClick,...props},icon(k));
const refKey = item => JSON.stringify(item.ref);
// 回想's filter (全部 | 卡自带 | 自动生成) is this device's choice, never the card's or the save's.
// So is its order (新的在前 | 旧的在前).
const SOURCE_KEY = 'dsh-tavern:cg-gallery-source', SOURCES = [['all',(globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")],['card',(globalThis.__dshTavernT?.("stageGallery.6ab55fbe") ?? "卡自带")],['scene',(globalThis.__dshTavernT?.("stageGallery.3a717034") ?? "自动生成")]];
const ORDER_KEY = 'dsh-tavern:cg-gallery-order';
function stored(key, values, fallback) { try { const value = window.localStorage.getItem(key); return values.includes(value) ? value : fallback; } catch (_) { return fallback; } }
function remember(key, value) { try { window.localStorage.setItem(key, value); } catch (_) {} }
// the grid's drawn scroll indicator: a thin thumb at the right edge, faint at rest, clear while the list moves or under the
// pointer, draggable; it hides when everything fits. The list itself scrolls by wheel, touch and keys as before.
function GalleryScrollbar({scroller}) {
    const h=React.createElement,bar=React.useRef(null),drag=React.useRef(null);
    useEffect(()=>{
        const box=scroller.current,node=bar.current;
        if (!box || !node) return;
        let timer=0;
        const paint=()=>{
            if (disposed) return;
            const track=node.clientHeight,room=box.scrollHeight-box.clientHeight;
            node.toggleAttribute('data-scrollable',room>1);
            if (room<=1) return;
            const size=Math.max(32,Math.round(track*box.clientHeight/box.scrollHeight));
            node.style.setProperty('--cg-sb-size',size+'px');node.style.setProperty('--cg-sb-at',Math.round((track-size)*box.scrollTop/room)+'px');
        };
        const moved=()=>{paint();node.setAttribute('data-moving','');window.clearTimeout(timer);timer=window.setTimeout(()=>node.removeAttribute('data-moving'),1200);};
        const resize=new ResizeObserver(paint);resize.observe(box);for(const child of box.children)resize.observe(child);
        const children=new window.MutationObserver(()=>{for(const child of box.children)resize.observe(child);paint();});children.observe(box,{childList:true});
        box.addEventListener('scroll',moved,{passive:true});paint();
        return ()=>{window.clearTimeout(timer);resize.disconnect();children.disconnect();box.removeEventListener('scroll',moved);};
    },[]);
    // the thumb follows the pointer; a press on the track pages toward it.
    function press(event) {
        const box=scroller.current,node=bar.current;
        if (!box || !node || event.pointerType==='mouse'&&event.button!==0) return;
        event.preventDefault();event.stopPropagation();
        const thumb=node.firstChild.getBoundingClientRect();
        if (event.target!==node.firstChild) {box.scrollBy({top:(event.clientY<thumb.top?-1:1)*box.clientHeight*.9,behavior:'smooth'});return;}
        node.setPointerCapture(event.pointerId);node.setAttribute('data-drag','');
        drag.current={y:event.clientY,top:box.scrollTop,k:(box.scrollHeight-box.clientHeight)/Math.max(1,node.clientHeight-thumb.height)};
    }
    function move(event) {const d=drag.current;if(d&&scroller.current)scroller.current.scrollTop=d.top+(event.clientY-d.y)*d.k;}
    function lift() {drag.current=null;bar.current?.removeAttribute('data-drag');}
    return h('div',{ref:bar,className:'fork-cg-scrollbar','aria-hidden':true,onPointerDown:press,onPointerMove:move,onPointerUp:lift,onPointerCancel:lift},h('b'));
}
// isolated gallery preview. No canonical state writes or played acknowledgements.
// onAspect hears the picture's width / height once it has loaded (the viewer fits its controls around it).
function CgGalleryImage({image,authority,focus,thumb=false,onAspect}) {
    const root=React.useRef(null),fill=React.useRef(null),[status,setStatus]=React.useState('loading');
    useEffect(()=>{
        const element=root.current,owner=getOwner();
        if (!element || !image || !owner) return;
        let active=true,pin=null,observer=null,visible=false,generation=0,pending=null,previewKey='';
        const consumer=createCgConsumer({clock:forkForeground,onFrame:frame=>cgPaintFrame(element,frame)});
        consumer.policy({reducedMotion:true});setStatus('loading');
        const preview=()=>{
            const rect=element.parentElement.getBoundingClientRect(),zoom=(focus||image.focus)?.zoom||1;
            return {width:rect.width*zoom,height:rect.height*zoom,dpr:window.devicePixelRatio||1};
        };
        const resize=new ResizeObserver(()=>{
            if (!active || disposed) return;
            consumer.redraw();
            if(thumb&&visible&&JSON.stringify(preview())!==previewKey)void load();
        });resize.observe(element.parentElement);if(!thumb)resize.observe(element);
        async function load() {
            if (!active || disposed) return;
            const token=++generation;pending?.abort();pending=new AbortController();
            const tier=thumb?preview():null;previewKey=JSON.stringify(tier);
            try {
                const prepared=await owner.prepare(image,authority,{usage:'cg-gallery',signal:pending.signal,...(tier?{preview:tier}:null)});
                if (!active || disposed || token!==generation) {prepared.release();return;}
                const previous=pin;pin=prepared;
                // the viewer's letterbox is the same picture, blurred (fill).
                if (fill.current) fill.current.src=prepared.value.media.url;
                try {await consumer.present({...prepared.value,focus:focus||image.focus},{snap:true});}
                finally {previous?.release();}
                if (active && !disposed && token===generation) setStatus('ready');
            } catch (_) {if(active&&!disposed&&token===generation)setStatus('error');}
        }
        if (thumb) {
            // observe the laid-out shell, and retire decoded images on viewport exit.
            observer=new IntersectionObserver(rows=>{
                if (!active || disposed) return;
                const next=rows.some(row=>row.isIntersecting);
                if(next===visible)return;visible=next;
                if(next)void load();
                else {generation++;pending?.abort();void consumer.present(null,{snap:true});pin?.release();pin=null;}
            });observer.observe(element.parentElement);
        } else void load();
        return ()=>{active=false;generation++;clean([()=>pending?.abort(),()=>observer?.disconnect(),()=>resize.disconnect(),()=>consumer.dispose(),()=>pin?.release()]);};
    },[image,authority,focus,thumb]);
    const h=React.createElement;
    return h('div',{className:'fork-cg-gallery-picture','data-status':status},
        thumb?null:h('img',{ref:fill,className:'fork-cg-gallery-fill',alt:'',draggable:false,onLoad:onAspect?event=>onAspect(event.currentTarget.naturalWidth/event.currentTarget.naturalHeight):undefined}),
        h('div',{ref:root,className:'fork-cg-stage'},h('img',{draggable:false}),h('img',{draggable:false})),
        status==='error'?h('span',{className:'fork-cg-gallery-missing',role:'status'},icon('warn'),thumb?null:(globalThis.__dshTavernT?.("modConfigUi.6050a575") ?? "素材不可用")):
        status==='loading'&&!thumb&&Spinner?h('span',{className:'fork-cg-gallery-loading',role:'status','aria-label':(globalThis.__dshTavernT?.("common.95b55abf") ?? "正在载入")},h(Spinner,null)):null);
}
function CgGallery({sessionId,store,onClose,onExit}) {
    const h=React.createElement,root=React.useRef(null),opener=React.useRef(null),lastCell=React.useRef(null),more=React.useRef(null);
    const [items,setItems]=React.useState([]),[cursor,setCursor]=React.useState(null),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(true);
    // newest first (the server's order); the filter shows only while the card has both its own and 自动生成 CGs (mixed).
    const [filter,setFilter]=React.useState(()=>stored(SOURCE_KEY,SOURCES.map(([key])=>key),'all')),[order,setOrder]=React.useState(()=>stored(ORDER_KEY,['newest','oldest'],'newest')),[mixed,setMixed]=React.useState(false),scroller=React.useRef(null);
    // the viewer shows the CG whose ref key is selected; the item itself is read from the latest list.
    const [selected,setSelected]=React.useState(null),[variant,setVariant]=React.useState(''),[focus,setFocus]=React.useState(null);
    const [uiOff,setUiOff]=React.useState(false),[active,setActive]=React.useState(false),[cropOpen,setCropOpen]=React.useState(false);
    // the viewer's size and the shown picture's aspect decide where its controls go (fork-cg-viewer data-fit).
    const viewerNode=React.useRef(null),[box,setBox]=React.useState(null),[aspect,setAspect]=React.useState(0);
    const revision=usePackRevision(),generation=React.useRef(0),reread=React.useRef(false),lastIndex=React.useRef(0),idle=React.useRef(0),swipe=React.useRef(null),swiped=React.useRef(false);
    const wasViewer=React.useRef(false),taps=React.useRef(null),toggleUi=React.useRef(null);
    // 手势缩放: the player's own view over the 完整/特写 composition, 1–4×: translate + scale on the pictures (the painter writes transform).
    const view=React.useRef({s:1,x:0,y:0}),pointers=React.useRef(new Map()),gesture=React.useRef(null),[zoomed,setZoomed]=React.useState(false);
    // a 场景生图 CG (row.scene): 在素材库中编辑 opens its entry in the 素材库; 🗑 removes it everywhere at once (busy | failed).
    const [removing,setRemoving]=React.useState(null);
    const source=store.getSnapshot().source,authority=JSON.stringify([source.sessionId,source.authorityEpoch]);
    const viewable=items.filter(item=>item.unlocked&&item.available);
    const index=selected?viewable.findIndex(item=>refKey(item)===selected):-1,item=index>=0?viewable[index]:null;
    const shown=item&&(item.variants.find(v=>v.key===variant)||item.variants.find(v=>v.key===item.defaultVariant)||item.variants[0]);
    async function load(next=null) {
        if (disposed) return;
        const token=++generation.current;setBusy(true);setError('');
        try {
            const result=await rpc('getCgGallery',{source:filter,order,...(next?{cursor:next}:{})},sessionId);
            if(disposed||token!==generation.current)return;
            if(next)reread.current=false;
            setItems(old=>next?[...old,...result.items]:result.items);setCursor(result.nextCursor);setMixed(result.mixed===true);
        } catch(e) {
            if(disposed||token!==generation.current)return;
            // a later page's cursor names the list as its first page was read; the list has changed since (a CG unlocked,
            // a pack written): read it again from the top, once until a later page loads again.
            if(next&&e.code==='REVISION_CONFLICT'&&!reread.current){reread.current=true;void load();return;}
            setError(e.code==='REVISION_CONFLICT'?(globalThis.__dshTavernT?.("stageGallery.3c0d67f4") ?? "素材目录已改变"):(globalThis.__dshTavernT?.("stageGallery.35dcdc49") ?? "回想没能载入"));
        }
        finally {if(!disposed&&token===generation.current)setBusy(false);}
    }
    // a new revision re-reads the list in place; the open CG stays open while it still exists.
    useEffect(()=>{void load();return()=>{generation.current++;};},[sessionId,revision,filter,order]);
    function restart() {setItems([]);setCursor(null);if(scroller.current)scroller.current.scrollTop=0;}
    function pick(next) {
        if (disposed || next===filter) return;
        remember(SOURCE_KEY,next);setFilter(next);restart();
    }
    function flip() {
        if (disposed) return;
        const next=order==='newest'?'oldest':'newest';
        remember(ORDER_KEY,next);setOrder(next);restart();
    }
    useEffect(()=>{
        opener.current=document.activeElement;root.current?.focus();
        return ()=>{if(idle.current)window.clearTimeout(idle.current);if(opener.current?.isConnected)opener.current.focus();};
    },[]);
    // the open CG left the list (deleted here or elsewhere): show the one now at its place, else the one before, else the grid.
    React.useLayoutEffect(()=>{
        if (disposed || !selected) return;
        if (index>=0) {lastIndex.current=index;return;}
        const next=viewable[Math.min(lastIndex.current,viewable.length-1)];
        if (next) {lastCell.current=refKey(next);setSelected(refKey(next));setVariant(next.defaultVariant);} else setSelected(null);
        setFocus(null);setRemoving(null);setCropOpen(false);
    },[items,selected]);
    React.useLayoutEffect(()=>{
        if (disposed || !root.current) return;
        const viewer=!!item,left=wasViewer.current&&!viewer;wasViewer.current=viewer;
        if (viewer && !root.current.contains(document.activeElement)) root.current.focus();
        else if (left) ([...root.current.querySelectorAll('[data-cg-cell]')].find(node=>node.dataset.cgCell===lastCell.current)||root.current).focus();
    },[selected,!!item,removing,uiOff]);
    useEffect(()=>{
        const node=viewerNode.current;
        if (!node) return;
        const observer=new ResizeObserver(()=>{if(!disposed)setBox({width:node.clientWidth,height:node.clientHeight});});
        observer.observe(node);
        return ()=>observer.disconnect();
    },[!!item]);
    // more of the list loads when its end scrolls into view; after a failed read only 刷新 reads again.
    useEffect(()=>{
        const node=more.current;
        if (!node || !cursor || busy || item || error) return;
        const observer=new IntersectionObserver(rows=>{if(!disposed&&rows.some(row=>row.isIntersecting))void load(cursor);},{root:node.parentElement});
        observer.observe(node);
        return ()=>observer.disconnect();
    },[cursor,busy,!!item,error]);
    function show(next) {
        if (disposed || !next) return;
        lastCell.current=refKey(next);setSelected(refKey(next));setVariant(next.defaultVariant);setFocus(null);setRemoving(null);setCropOpen(false);
    }
    const go=step=>{if(removing!=='busy')show(viewable[index+step]);};
    const cycle=step=>{if(!item||item.variants.length<2||removing==='busy')return;const list=item.variants,at=list.indexOf(shown);setVariant(list[(at+step+list.length)%list.length].key);};
    function leave() {if(disposed)return;setSelected(null);setFocus(null);setRemoving(null);setCropOpen(false);setUiOff(false);}
    function back() {if(disposed)return;if(cropOpen)setCropOpen(false);else if(item)leave();else onClose();}
    function edit() {if(disposed||!item||!openLibrary)return;const ref=item.ref;(onExit||onClose)();void openLibrary(sessionId,{packId:ref.packId,kind:'cg',figureId:ref.assetId});}
    async function remove() {
        if(disposed||!item||removing==='busy')return;
        setRemoving('busy');
        const gone=selected;
        try {await rpc('removeSceneCg',{ref:item.ref},sessionId);if(disposed)return;setRemoving(null);setItems(old=>old.filter(row=>refKey(row)!==gone));void load();}
        catch(_) {if(!disposed)setRemoving('failed');}
    }
    function key(event) {
        if (disposed) return;
        event.stopPropagation();
        if(event.key==='Escape'){event.preventDefault();back();return;}
        if(item && !cropOpen && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
            event.preventDefault();
            if(event.key==='ArrowLeft'||event.key==='ArrowRight')go(event.key==='ArrowRight'?1:-1);else cycle(event.key==='ArrowDown'?1:-1);
        }
        if(event.key==='Tab') {
            event.preventDefault();
            if(item&&uiOff){setUiOff(false);return;}
            const buttons=[...root.current.querySelectorAll('button:not(:disabled)')].filter(node=>node.checkVisibility({visibilityProperty:true}));
            const at=buttons.indexOf(document.activeElement);buttons[(at+(event.shiftKey?buttons.length-1:1))%buttons.length]?.focus();
        }
    }
    useEffect(()=>{window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);},[selected,variant,uiOff,removing,cropOpen,items,onClose]);
    // pointer over the viewer lights the controls; still for 3 s, they settle back.
    function wake(event) {
        if (event.pointerType!=='mouse') return;
        if (!active) setActive(true);
        if (idle.current) window.clearTimeout(idle.current);
        idle.current=window.setTimeout(()=>{idle.current=0;if(!disposed)setActive(false);},3000);
    }
    // a tap folds the controls once no second tap follows; a double tap toggles 1× and 2.5× at its point.
    toggleUi.current=()=>{if(!uiOff)root.current?.focus();setUiOff(!uiOff);};
    // a tap is read from the pointer itself (a press released in place), as a browser does not click after every touch.
    function tap(point) {
        if (cropOpen) {setCropOpen(false);return;}
        const last=taps.current;
        if (last && Math.hypot(point.x-last.x,point.y-last.y)<40) {
            window.clearTimeout(last.timer);taps.current=null;
            setView(view.current.s>1?{s:1,x:0,y:0}:zoomAt(view.current,point,point,2.5),true);return;
        }
        if (last) window.clearTimeout(last.timer);
        taps.current={...point,timer:window.setTimeout(()=>{taps.current=null;if(!disposed)toggleUi.current();},280)};
    }
    const frame=()=>viewerNode.current?.querySelector(':scope > .fork-cg-gallery-picture > .fork-cg-stage');
    // the view that keeps the picture's point under `anchor` at `point`, zoomed to s.
    function zoomAt(from,point,anchor,s) {
        const r=frame().getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;s=Math.min(4,Math.max(1,s));
        return {s,x:point.x-cx-s*(anchor.x-cx-from.x)/from.s,y:point.y-cy-s*(anchor.y-cy-from.y)/from.s};
    }
    // zoomed, the picture covers its frame on each axis it outgrows and stays centred on the others; 1× is the composition itself.
    function setView(next,animate=false) {
        const stage=frame();
        if (!stage) return;
        const images=stage.querySelectorAll('img'),image=images[1],old=view.current;
        let {s,x,y}=next;
        if (s<=1.001 || !image.naturalWidth) {s=1;x=0;y=0;}
        else {
            const f=stage.getBoundingClientRect(),r=image.getBoundingClientRect(),k=Math.min(r.width/image.naturalWidth,r.height/image.naturalHeight);
            // per axis: the picture's centre at 1× (from the frame's centre), its half size at s, and how far it may move.
            const axis=(next,shift,drawn,start,size,from,to)=>{
                const base=((from+to)/2-start-size/2-shift)/old.s,room=s*drawn/old.s/2-size/2,d=s*base;
                return room>0?Math.min(room-d,Math.max(-room-d,next)):-d;
            };
            x=axis(x,old.x,image.naturalWidth*k,f.left,f.width,r.left,r.right);
            y=axis(y,old.y,image.naturalHeight*k,f.top,f.height,r.top,r.bottom);
        }
        view.current={s,x,y};
        const motion=animate&&!stage.closest('[data-reduced-motion]')?'translate .22s ease-out, scale .22s ease-out':'';
        for (const node of images) {node.style.transition=motion;node.style.translate=s>1?`${x}px ${y}px`:'';node.style.scale=s>1?String(s):'';}
        setZoomed(s>1);
    }
    // switching CG, 差分 or 构图, or resizing the viewer, starts again from the composition.
    React.useLayoutEffect(()=>{if(!disposed)setView({s:1,x:0,y:0});},[selected,variant,focus,box?.width,box?.height]);
    // pinch zooms about the fingers' midpoint; one finger pans only while zoomed; at 1× a horizontal swipe changes the CG.
    function press(event) {
        if (event.target.closest('button, .fork-cg-crop-menu') || event.pointerType==='mouse'&&event.button!==0) return;
        if (!pointers.current.size) swiped.current=false;
        pointers.current.set(event.pointerId,{x:event.clientX,y:event.clientY,from:{x:event.clientX,y:event.clientY}});
        const list=[...pointers.current.values()];
        if (list.length===2) {
            swipe.current=null;swiped.current=true;
            gesture.current={type:'pinch',view:view.current,mid:{x:(list[0].x+list[1].x)/2,y:(list[0].y+list[1].y)/2},dist:Math.hypot(list[0].x-list[1].x,list[0].y-list[1].y)||1};
        } else if (list.length===1) {
            gesture.current=view.current.s>1?{type:'pan',view:view.current,x:event.clientX,y:event.clientY}:null;
            swipe.current=view.current.s>1||event.pointerType==='mouse'?null:{x:event.clientX,y:event.clientY};
        }
    }
    function drag(event) {
        wake(event);
        const at=pointers.current.get(event.pointerId),g=gesture.current;
        if (!at) return;
        at.x=event.clientX;at.y=event.clientY;
        if (g?.type==='pinch' && pointers.current.size===2) {
            const [a,b]=[...pointers.current.values()],dist=Math.hypot(a.x-b.x,a.y-b.y);
            setView(zoomAt(g.view,{x:(a.x+b.x)/2,y:(a.y+b.y)/2},g.mid,g.view.s*dist/g.dist));
        } else if (g?.type==='pan') {
            const dx=event.clientX-g.x,dy=event.clientY-g.y;
            if (Math.hypot(dx,dy)>6) swiped.current=true;
            setView({s:g.view.s,x:g.view.x+dx,y:g.view.y+dy});
        }
    }
    function lift(event) {
        const at=pointers.current.get(event.pointerId);
        if (!at) return;
        pointers.current.delete(event.pointerId);
        const rest=[...pointers.current.values()];
        if (!rest.length && !swiped.current && Math.hypot(event.clientX-at.from.x,event.clientY-at.from.y)<10) {swipe.current=null;tap({x:event.clientX,y:event.clientY});return;}
        gesture.current=rest.length===1&&view.current.s>1?{type:'pan',view:view.current,...rest[0]}:null;
        const start=swipe.current;swipe.current=null;
        if (!start || rest.length) return;
        const dx=event.clientX-start.x,dy=event.clientY-start.y;
        if (Math.abs(dx)<48 || Math.abs(dx)<Math.abs(dy)*1.5) return;
        swiped.current=true;go(dx<0?1:-1);
    }
    function drop(event) {pointers.current.delete(event.pointerId);gesture.current=null;swipe.current=null;}
    // wheel or a trackpad pinch zooms about the pointer (not the page).
    useEffect(()=>{
        const node=viewerNode.current;
        if (!node) return;
        const wheel=event=>{
            if (event.target.closest('.fork-cg-viewer-ui button, .fork-cg-variants, .fork-cg-crop-menu')) return;
            event.preventDefault();
            const step=event.deltaY*(event.deltaMode===1?16:1)*(event.ctrlKey?0.01:0.002),point={x:event.clientX,y:event.clientY};
            setView(zoomAt(view.current,point,point,view.current.s*Math.exp(-step)));
        };
        node.addEventListener('wheel',wheel,{passive:false});
        return ()=>node.removeEventListener('wheel',wheel);
    },[!!item]);
    useEffect(()=>()=>{if(taps.current)window.clearTimeout(taps.current.timer);},[]);
    function viewer() {
        // 构图 only when the CG has focus areas: 「完整」|「特写」, a labelled pair; several areas put them in a menu under 特写.
        const hints=item.focusHints,many=hints.length>1;
        const mode=(k,label,pressed,onClick,props)=>h('button',{type:'button',className:'fork-cg-compose-mode','data-k':k,'aria-pressed':pressed,onClick,...props},icon(k),h('span',null,label));
        // a picture narrower than the viewer leaves side bands; wide enough ones (side) hold the controls beside it.
        const band=aspect&&box?Math.floor((box.width-box.height*aspect)/2):0,fit=band>=280?'side':'over';
        return h('div',{ref:viewerNode,className:'fork-cg-viewer','data-ui':uiOff?'off':'on','data-active':active||undefined,'data-fit':fit,'data-zoomed':zoomed||undefined,
                style:aspect?{'--cg-ar':aspect,'--cg-band':band+'px'}:undefined,
                onPointerMove:drag,onPointerLeave:()=>setActive(false),onPointerDown:press,onPointerUp:lift,onPointerCancel:drop},
            h(CgGalleryImage,{image:shown?.image,authority,focus,onAspect:setAspect}),
            h('div',{className:'fork-cg-viewer-ui'},
                h('div',{className:'fork-cg-viewer-scrim'}),
                h('header',{className:'fork-cg-viewer-top'},h('h2',null,item.label),
                    h('div',{className:'fork-cg-viewer-acts'},
                        item.scene&&openLibrary?round('edit',(globalThis.__dshTavernT?.("stageGallery.b4d9212e") ?? "在素材库中编辑"),edit):null,
                        item.scene?round('remove',(globalThis.__dshTavernT?.("stageGallery.67e1984c") ?? "删除这张 CG"),remove,{'aria-busy':removing==='busy'||undefined}):null,
                        round('close',(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),leave)),
                    removing==='failed'?h('p',{className:'fork-cg-remove-error',role:'alert'},icon('warn'),(globalThis.__dshTavernT?.("stageGallery.ed71c20d") ?? "没能删除，可以再试一次")):null),
                // the bottom row: on phones ‹ 差分 构图 › in one line; wider, its parts take their own places (display: contents).
                h('div',{className:'fork-cg-viewer-bottom'},
                index>0?round('prev',(globalThis.__dshTavernT?.("common.b9f734ae") ?? "上一张"),()=>go(-1),{className:'fork-cg-round fork-cg-nav is-prev'}):null,
                index<viewable.length-1?round('next',(globalThis.__dshTavernT?.("common.9a3dc99d") ?? "下一张"),()=>go(1),{className:'fork-cg-round fork-cg-nav is-next'}):null,
                // 差分: a strip of mini pictures, bottom centre; the lit one is shown.
                item.variants.length>1?h('div',{className:'fork-cg-variants',role:'group','aria-label':(globalThis.__dshTavernT?.("common.f611e26f") ?? "差分")},item.variants.map(v=>h('button',{key:v.key,type:'button',className:'fork-cg-variant','aria-label':v.label,'data-tip':v.label,'aria-pressed':v===shown,onClick:()=>setVariant(v.key)},
                    h(CgGalleryImage,{image:v.image,authority,thumb:true})))):null,
                hints.length?h('div',{className:'fork-cg-crop',role:'group','aria-label':(globalThis.__dshTavernT?.("stageGallery.6fa371b5") ?? "构图")},
                    mode('full',(globalThis.__dshTavernT?.("worldbookSwitcher.6e6e5811") ?? "完整"),!focus,()=>{setFocus(null);setCropOpen(false);}),
                    mode('zoom',(globalThis.__dshTavernT?.("stageGallery.5a380a0a") ?? "特写"),!!focus,()=>{if(many)setCropOpen(!cropOpen);else setFocus(hints[0]);},many?{'aria-haspopup':'menu','aria-expanded':cropOpen}:{}),
                    cropOpen?h('div',{className:'fork-cg-crop-menu',role:'menu','aria-label':(globalThis.__dshTavernT?.("stageGallery.5a380a0a") ?? "特写")},hints.map(choice=>h('button',{key:choice.key,type:'button',role:'menuitemradio','aria-checked':focus?.key===choice.key,
                        onClick:()=>{setFocus(choice);setCropOpen(false);}},icon('check'),choice.label))):null):null)));
    }
    function grid() {
        return h('div',{className:'fork-cg-grid-page'},
            h('header',{className:'fork-cg-grid-top'},h('h2',null,(globalThis.__dshTavernT?.("common.d8350149") ?? "回想")),
                mixed?h('div',{className:'fork-cg-filter',role:'group','aria-label':(globalThis.__dshTavernT?.("common.dcce9a14") ?? "筛选")},SOURCES.map(([key,label])=>h('button',{key,type:'button',className:'fork-cg-compose-mode','aria-pressed':filter===key,onClick:()=>pick(key)},label))):null,
                round('sort',order==='newest'?(globalThis.__dshTavernT?.("stageGallery.7b1ee234") ?? "新的在前"):(globalThis.__dshTavernT?.("stageGallery.635abdc4") ?? "旧的在前"),flip,{'data-order':order}),
                round('close',(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),onClose)),
            h('div',{className:'fork-cg-gallery-body'},
            h('div',{ref:scroller,className:'fork-cg-gallery-scroll'},
                !busy&&!error&&!items.length&&EmptyState?h(EmptyState,{text:(globalThis.__dshTavernT?.("stageGallery.cee3db50") ?? "还没有 CG"),icon:'empty'}):null,
                items.length?h('div',{className:'fork-cg-gallery-grid'},items.map(row=>{
                    const open=row.unlocked&&row.available,label=open?row.label:row.unlocked?(globalThis.__dshTavernT?.("modConfigUi.6050a575") ?? "素材不可用"):(globalThis.__dshTavernT?.("stageGallery.196b839b") ?? "尚未解锁");
                    return h('button',{key:refKey(row),'data-cg-cell':refKey(row),type:'button',className:'fork-cg-gallery-cell','data-state':open?'open':row.unlocked?'missing':'locked',
                            'aria-label':label,title:open?undefined:label,disabled:!open,onClick:()=>show(row)},
                        open?h(CgGalleryImage,{image:row.variants.find(v=>v.key===row.defaultVariant)?.image,authority,thumb:true}):icon(row.unlocked?'warn':'lock'),
                        open?h('span',{className:'fork-cg-cell-title'},row.label):null);
                })):null,
                cursor?h('div',{ref:more,className:'fork-cg-more'},busy&&Spinner?h(Spinner,null):null):null),
            h(GalleryScrollbar,{scroller})));
    }
    return h('section',{ref:root,tabIndex:-1,role:'dialog','aria-modal':true,'aria-label':(globalThis.__dshTavernT?.("common.d8350149") ?? "回想"),className:'fork-cg-gallery'+(item?' is-viewing':''),
            onClick:e=>e.stopPropagation(),onWheel:e=>e.stopPropagation(),onContextMenu:e=>{e.preventDefault();e.stopPropagation();}},
        item?viewer():grid(),
        busy&&!items.length?h('p',{className:'fork-cg-gallery-wait',role:'status','aria-label':(globalThis.__dshTavernT?.("stageGallery.c40d3289") ?? "正在读取回想")},Spinner?h(Spinner,null):null):null,
        error?h('p',{className:'fork-cg-gallery-error',role:'alert'},icon('warn'),error,h('button',{type:'button',onClick:()=>load()},(globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"))):null);
}

// Whether this chat's 回想 has anything to show (a CG of the card's packs, locked or not, or an unlock): the gallery's own list
// (getCgGallery), its first cell only. Read on a pack revision and again whenever `refresh` changes (the stage menu opening);
// the last answer stands while a read runs. null until the first answer; a failed read is false (the gallery would show nothing).
function useGalleryPresence(sessionId,refresh) {
    const revision=usePackRevision(),[present,setPresent]=React.useState(null),generation=React.useRef(0);
    useEffect(()=>{
        const token=++generation.current;
        rpc('getCgGallery',{limit:1},sessionId).then(result=>result.items.length>0,()=>false)
            .then(next=>{if(!disposed&&token===generation.current)setPresent(next);});
        return ()=>{generation.current++;};
    },[sessionId,revision,refresh]);
    return present;
}

return {Gallery:CgGallery, Image:CgGalleryImage, usePresence:useGalleryPresence, dispose() {
    if (disposed) return;
    disposed = true;
    clean([...cleanups]);
}};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageGallery};
