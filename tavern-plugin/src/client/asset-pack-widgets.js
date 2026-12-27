// Generic widgets of the asset-pack UI (included inside createAssetPackUI; shares h, Button, Glyph, Help, Modal, Actions, TopLayer,
// canPortal, errorText, useOverlay). Popover / MenuItem / ConfirmDialog / StageSection / SwitchRow / HintLine / cellMenuTrigger are used
// by the core pack pages and by the stage package pages (asset-pack-{gen,card,engine}-ui.js, mod-manager.js), which receive them
// through createStageAssetPackViews (stageScope.names). Moved verbatim from asset-pack-card-ui.js.
// which first-level sections are folded, in the
// panel's localStorage UI preferences: {[section title]: true (folded) | false (open)}; a missing entry is the default.
const STAGE_FOLD_KEY='dsh-tavern:stage-panel-folded';
function stageFoldRead() { try { const value=JSON.parse(localStorage.getItem(STAGE_FOLD_KEY)||'{}'); return value&&typeof value==='object'&&!Array.isArray(value)?value:{}; } catch(_) { return {}; } }
function useStageFold(key,fallback=false) {
  const [folded,setState]=React.useState(()=>{const stored=stageFoldRead()[key];return typeof stored==='boolean'?stored:fallback;});
  const set=value=>{setState(value);try{localStorage.setItem(STAGE_FOLD_KEY,JSON.stringify({...stageFoldRead(),[key]:!!value}));}catch(_){}};
  return [folded,set];
}
// 舞台模式 does not need 对话气泡 (a card whose own play shows on the stage leaves bubbles off, 主人 12-20).
const STAGE_REQUIRES={dialogue:[],voice:['dialogue'],stage:[]};
const STAGE_NAMES={dialogue:(globalThis.__dshTavernT?.("assetPackWidgets.2d36381e") ?? "对话气泡"),voice:(globalThis.__dshTavernT?.("common.0f10bb37") ?? "配音"),stage:(globalThis.__dshTavernT?.("assetPackWidgets.f1da5eb3") ?? "舞台模式")};
function stageMissing(key,active) { return [...STAGE_REQUIRES[key],key].filter(k=>!active[k]); }
// Section with the 「需要… · 去开启」 shortcut; a blocked body stays visible but inert. `help` is a 「?」 beside the title.
// `aside` (optional) is a node between the title and the action, for a section that lays its head out as a table (提示词).
// the title (with its count and a quiet chevron) is a button that folds the
// section; the 「?」 and the head's actions stay outside it and never fold. Expanded by default; `reveal` (e.g. 素材包 while
// managing or exporting) unfolds it. The folded state is remembered per section (useStageFold).
// `onFold(folded)` (optional) hears the heading's toggle; `focusToggle` focuses it on mount (a section that swaps its body
// in when opened, 提示词, keeps the focus on its heading).
function StageSection({detail=false,variant='plain',title,meta,help,need,active,onEnable,children,className,action,aside,foldKey,reveal,level=1,defaultFolded=false,lead,onFold,focusToggle=false}) {
  const missing=need?stageMissing(need,active):[],blocked=missing.length>0;
  const [folded,setFolded]=useStageFold(foldKey||title,defaultFolded),bodyId=React.useId(),toggleRef=React.useRef(null);
  React.useEffect(()=>{if(reveal&&folded)setFolded(false);},[reveal]);
  React.useEffect(()=>{if(focusToggle)toggleRef.current?.focus?.({preventScroll:true});},[]);
  const modern=typeof tavernModernUi!=='undefined'&&tavernModernUi?.workbenches?.AssetPackPrimitives;
  if(modern?.PackStageSectionUi)return h(modern.PackStageSectionUi,{title,meta,help:help&&h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: title }) : (title+' 说明'))}),blocked,folded,level,className,bodyId,toggleRef,
    onToggle:()=>{setFolded(!folded);onFold?.(!folded);},lead,aside,action,
    needLabel:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.a538e7ae", { p0: STAGE_NAMES[need] }) : ('需要'+STAGE_NAMES[need])),
    enableLabel:(globalThis.__dshTavernT?.("common.13ec1708") ?? "去开启"),onEnable:()=>onEnable(need)},
    h(AssetPackPanelBoundary,{name:foldKey||(typeof title==='string'?title:'section')},children));
  return h('section',{className:'ap-section'+(className?' '+className:''),'data-blocked':blocked||undefined,'data-folded':folded||undefined,'data-level':level},
    // title → count → 「?」, the 「?」 always last.
    h('header',{className:'ap-section-head'},lead,h(level===2?'h4':'h3',null,
        h('button',{type:'button',className:'ap-section-toggle','aria-expanded':!folded,'aria-controls':bodyId,ref:toggleRef,onClick:()=>{setFolded(!folded);onFold?.(!folded);}},
          h('span',{className:'ap-section-title'},title),meta!==undefined&&!blocked&&h('span',{className:'ap-section-meta'},meta),
          h('span',{className:'ap-section-chevron','aria-hidden':true},h(Glyph,{name:'chevDown'}))),
        help&&h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: title }) : (title+' 说明'))})),
      !blocked&&aside||null,
      blocked?h('span',{className:'ap-need'},(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.a538e7ae", { p0: STAGE_NAMES[need] }) : ('需要'+STAGE_NAMES[need])),' · ',h(Button,{className:'ap-inline-link',onClick:()=>onEnable(need)},(globalThis.__dshTavernT?.("common.13ec1708") ?? "去开启"))):action||null),
    // one section that fails to render shows its own ⚠ + 重试; the rest of the page keeps working.
    h('div',{className:'ap-section-body',id:bodyId,hidden:folded||undefined,inert:blocked||undefined},h(AssetPackPanelBoundary,{name:foldKey||(typeof title==='string'?title:'section')},children)));
}
// Icon + short name + switch. No subtitle: a dependent switch is disabled and greyed while its upstream switch is
// off, and only then carries a 「?」 naming what it needs. `help` is an optional 「?」 for a truly unclear name.
// `ariaLabel` (optional) is a longer accessible name that still contains the visible label (「配音」 → 「为这个角色配音」).
// `status` is a compact HintLine shown on the row, between the name and the switch (no line under the row).
// a row with a detail page (`onOpen(rowElement)`, its 「›」 in `status`) opens
// it from anywhere but the switch — icon, name, empty space, ⚠; only the switch toggles (Space). The 「›」 is the keyboard
// route (Enter) and its focus ring is drawn around the row. A row without a page keeps the whole-row <label> toggle.
// `tag` (基础设置): a four-state text switch (StageSwitchTag) in place of the on/off switch; the row is then never a <label>.
function SwitchRow({label,ariaLabel,icon,help,checked,disabled,onChange,status,onOpen,tag}) {
  const name=h('span',{className:'ap-switch-name'},icon&&h(Glyph,{name:icon}),h('span',null,label),help&&h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: label }) : (label+' 说明'))}));
  const modern=typeof tavernModernUi!=='undefined'&&tavernModernUi?.workbenches?.AssetPackPrimitives;
  if(modern?.PackSwitchRowUi)return h(modern.PackSwitchRowUi,{label,ariaLabel,name,checked,disabled,onChange,status,onOpen,tag,onRowClick:onOpen?switchRowClick(onOpen):undefined});
  if(tag)return h('div',{className:'ap-switch-row has-tag'+(onOpen?' is-openable':''),'data-disabled':disabled||undefined,onClick:onOpen?switchRowClick(onOpen):undefined},
    h('div',{className:'ap-switch-main'},name,status||null,tag));
  // The switch comes first in the DOM (CSS order puts it on the right) so the label's control is the switch, not the 「?」.
  const toggle=h(Switch,{bare:true,label:ariaLabel||label,checked,disabled,onChange}); // the one switch (inline-field.js)
  // no state tag beside the switch — the switch is the state; a row that needs an
  // action adds the ⚠ chip only.
  if(!onOpen)return h('div',{className:'ap-switch-row','data-disabled':disabled||undefined},h('label',{className:'ap-switch-main'},toggle,name,status||null));
  return h('div',{className:'ap-switch-row is-openable','data-disabled':disabled||undefined,onClick:switchRowClick(onOpen)},
    h('div',{className:'ap-switch-main'},h('label',{className:'ap-switch-hit'},toggle),name,status||null));
}
// A click on an openable row that is not on one of its own controls (switch, 「›」, 「?」, chips, menus — portalled ones
// bubble through React, hence the contains check) opens the row's page.
const switchRowClick=open=>e=>{const target=e.target;
  if(!e.currentTarget.contains(target)||target.closest?.('button,a,input,label,[role=menu],[role=menuitem],[role=dialog]'))return;open(e.currentTarget);};
// A state that needs an action (not an explanation, panel-ui-design.md §一.5): a warning mark + one link chip, never a
// grey note. Compact (on a switch row): the state is only the mark's tooltip / accessible name and the chip's
// accessible name; standalone: the short state stays beside the mark in normal ink.
// `link`: the state itself is the way to fix it (one button ⚠ + the short state, no chip), e.g. 自动素材's 「未配置」 (主人 11-22).
function HintLine({text,action,onAction,compact,link,label}) {
  const modern=typeof tavernModernUi!=='undefined'&&tavernModernUi?.workbenches?.AssetPackPrimitives;
  if(modern?.PackHintLineUi)return h(modern.PackHintLineUi,{text,action,onAction,compact,link,label});
  const chip=action&&h(Button,{className:'ap-hint-chip',...(compact?{'aria-label':action+'（'+text+'）',title:text}:{}),onClick:onAction},action);
  if(link)return h('button',{type:'button',className:'ap-hint-line is-link','aria-label':label||text,title:label||undefined,onClick:onAction},h('span',{className:'ap-hint-mark','aria-hidden':true},h(Glyph,{name:'warning'})),h('span',null,text));
  if(compact)return h('span',{className:'ap-hint-line is-compact'},h('span',{className:'ap-hint-mark',role:'img','aria-label':text,title:text},h(Glyph,{name:'warning'})),chip);
  return h('p',{className:'ap-hint-line'},h('span',{className:'ap-hint-mark','aria-hidden':true},h(Glyph,{name:'warning'})),h('span',null,text),chip);
}
// Small anchored menu / popover; closes on outside pointer or Escape.
// packs-v3: inside a dialog the menu stays anchored in place (the dialog already sits in the top layer). Elsewhere (a
// panel row's state tag) it floats in the top layer, placed against the window: under the trigger, or above it when
// the window has more room there, kept inside the window edges. A short or clipped panel (the bottom dock) never cuts it.
// `fit` (a select-like trigger): the menu starts at the trigger's left edge and is at least as wide as the trigger;
// `limit` is the tallest the menu grows before it scrolls.
function popoverPlace(anchor,size,view,fit=false) {
  const gap=4,edge=8,below=view.height-anchor.bottom-gap-edge,above=anchor.top-gap-edge,up=size.height>below&&above>below;
  const maxHeight=Math.max(0,Math.floor(up?above:below)),height=Math.min(size.height,maxHeight),width=fit?Math.max(size.width,anchor.width):size.width;
  const top=up?Math.max(edge,anchor.top-gap-height):Math.max(edge,Math.min(anchor.bottom+gap,view.height-edge-height));
  const left=Math.max(edge,Math.min(fit?anchor.left:anchor.right-width,view.width-edge-width));
  return {top:Math.round(top),left:Math.round(left),maxHeight,up,...(fit?{minWidth:Math.round(Math.min(anchor.width,view.width-2*edge))}:{})};
}
// A floating menu is re-placed whenever its box resizes (操作 → 复制到…'s pack list, a list loading behind its spinner).
// ResizeObserver runs after layout and before paint, so the new place shows in the same frame; no MutationObserver
// (the engine UI architecture ratchets their count down, docs/specs/ui-architecture.md §3.2 / §4).
function watchMenu(node,update) {
  if(!node||typeof ResizeObserver!=='function')return()=>{};
  const resize=new ResizeObserver(update);
  resize.observe(node);
  return()=>resize.disconnect();
}
// `stopClicks`: clicks on the trigger or in the menu (portalled menus bubble through React) stay inside the anchor, so a
// clickable row around it (PackRow) never also acts.
// `float` lets a menu inside a dialog float too — a 差分 tile's menu is wider than its tile and
// would be clipped by the scrolling figure column.
function Popover({label,trigger,className,content,fit=false,limit=320,stopClicks=false,float=false}) {
  const [open,setOpen]=React.useState(false),[floating,setFloating]=React.useState(false),[place,setPlace]=React.useState(null),root=React.useRef(null),menu=React.useRef(null);
  const close=()=>{setOpen(false);setPlace(null);};
  const toggle=()=>{if(open){close();return;}setFloating(canPortal()&&(float||!root.current?.closest?.('.ap-modal')));setOpen(true);};
  // outside press / Esc through the shared popup stack — only the topmost popup closes.
  useOverlay(open,()=>[root.current,menu.current],reason=>{close();if(reason==='escape')root.current?.querySelector?.('button')?.focus?.();});
  // packs-v3: a menu opened near the bottom of a scrolling modal scrolls itself into view instead of being clipped.
  React.useEffect(()=>{if(open&&!floating)root.current?.querySelector?.('.ap-popover')?.scrollIntoView?.({block:'nearest'});},[open,floating]);
  React.useLayoutEffect(()=>{
    if(!open||!floating||typeof window==='undefined')return;
    const update=()=>{const anchor=root.current?.getBoundingClientRect?.(),node=menu.current;if(!anchor||!node)return;
      const next=popoverPlace(anchor,{width:node.offsetWidth,height:Math.min(limit,Math.max(node.offsetHeight,node.scrollHeight))},{width:window.innerWidth,height:window.innerHeight},fit);
      // also straight onto the node: a menu whose content grows (操作 → 复制到…'s pack list) moves in the frame it grows,
      // not one frame later after React renders.
      if(node.style.visibility!=='hidden'){node.style.left=next.left+'px';node.style.top=next.top+'px';}
      setPlace(p=>p&&p.top===next.top&&p.left===next.left&&p.maxHeight===next.maxHeight&&p.minWidth===next.minWidth?p:next);};
    // content that arrives after opening (a voice list loading behind its spinner) re-places the menu at once, so it never
    // sits half off the window until the first scroll moves it out from under the pointer.
    const unwatch=watchMenu(menu.current,update);
    update();window.addEventListener('resize',update);window.addEventListener('scroll',update,true);
    return()=>{unwatch();window.removeEventListener('resize',update);window.removeEventListener('scroll',update,true);};
  },[open,floating]);
  // Keyboard users land on the menu (it is no longer next to the trigger in the document): its search box, else the
  // checked item, else the first one. only once the menu is placed — until then it is
  // visibility:hidden and cannot take focus.
  const placed=!!place;
  React.useEffect(()=>{
    if(!open||!floating||!placed)return;
    const first=['input[type=search]','[aria-checked="true"]','button:not(:disabled),input'].reduce((found,selector)=>found||menu.current?.querySelector?.(selector),null);first?.focus?.({preventScroll:true});
  },[open,floating,placed]);
  const items=open&&content(close);
  const popover=open&&(floating?h(TopLayer,null,h('div',{className:'ap-popover-anchor is-floating'+(className?' '+className:'')},
      h('div',{ref:menu,className:'ap-popover is-floating','data-placement':place?.up?'top':'bottom','data-pop-open':placed?'true':undefined,role:'menu','aria-label':label,
        style:place?{top:place.top+'px',left:place.left+'px',maxHeight:Math.min(limit,place.maxHeight)+'px',...(place.minWidth?{minWidth:place.minWidth+'px'}:{})}:{top:'0px',left:'0px',visibility:'hidden'}},items))):
    h('div',{className:'ap-popover','data-pop-open':'true',role:'menu','aria-label':label},items));
  return h('div',{className:'ap-popover-anchor'+(className?' '+className:''),ref:root,onClick:stopClicks?e=>e.stopPropagation():undefined,onKeyDown:e=>{if(e.key==='Escape'&&open){e.stopPropagation();close();root.current?.querySelector?.('button')?.focus?.();}}},
    trigger({open,toggle}),popover);
}
// the trigger of a picture cell's own menu (R9: 立绘 / 头像 差分 tiles,
// the 服装设定图 cell) — one implementation for every such grid. Touch (a coarse pointer): a tap opens the menu, as before.
// Mouse / keyboard (a fine pointer): click or Enter does the cell's primary thing (`onPrimary`: select / view), and the
// menu opens on right click, Shift+F10 or the context-menu key (aria-keyshortcuts); a cell without a primary thing opens
// its menu on click. The input is told by the click's own pointerType, else by (pointer: coarse) — never by width.
// `onMenu` runs whenever the menu is opened (the 差分 tile also selects itself then).
function cellTouchInput(event) {
  const type=event?.nativeEvent?.pointerType||event?.pointerType;
  if(type)return type==='touch';
  return typeof window!=='undefined'&&!!window.matchMedia?.('(pointer: coarse)')?.matches;
}
const menuKey=event=>event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey;
function cellMenuTrigger({open,toggle,onPrimary=null,onMenu=null}) {
  const show=()=>{onMenu?.();if(!open)toggle();};
  return {'aria-haspopup':'menu','aria-expanded':open,'aria-keyshortcuts':'Shift+F10 ContextMenu',
    onClick:event=>{if(!onPrimary||cellTouchInput(event)){onMenu?.();toggle();return;}if(open)toggle();onPrimary();},
    onContextMenu:event=>{event?.preventDefault?.();event?.stopPropagation?.();show();},
    onKeyDown:event=>{if(menuKey(event)){event.preventDefault();event.stopPropagation();show();}}};
}
// The one right-click / long-press menu of something that has a click of its own (a library list row, a pack row, an
// outfit tile, the model preview, a voice row): its click (and a tap) keeps doing that; the menu opens on right click
// anywhere on it, Shift+F10 / the menu key, or a long press on touch (the click that ends the press is swallowed and the
// system's text selection does not start: [data-hold-menu] in theme.css). The browser's own menu is replaced there only.
// useContextMenu({label, content(close), onMenu, hold, disabled}) → {target, trigger, layer, show}: spread `target` on that
// element, `trigger` on its focusable button, render `layer` anywhere (it is portalled; events in it stay inside);
// show(element) opens the same menu under that element (a ⋯ button beside the right click). The
// menu opens at the pointer (keyboard: under the element's left edge), floats in the top layer, ↑↓ move between its items,
// and it closes like every popup (useOverlay: outside press; Esc returns focus) or on a scroll outside it.
// `hold:false`: the caller owns the long press — a reorderable row turns a hold that did not drag into a contextmenu event.
const MENU_HOLD_MS=500,MENU_HOLD_SLOP=8;
function useContextMenu({label,content,onMenu=null,hold=true,disabled=false,limit=420}) {
  const [at,setAt]=React.useState(null),[place,setPlace]=React.useState(null),menu=React.useRef(null),press=React.useRef({timer:0,fired:false,touch:false,x:0,y:0});
  const off=disabled||!content;
  const close=()=>{setAt(null);setPlace(null);};
  const back=()=>{const node=at?.focus?.isConnected?at.focus:at?.el?.querySelector?.('[aria-keyshortcuts]');node?.focus?.({preventScroll:true});};
  const open=(el,x,y)=>{const active=typeof document!=='undefined'?document.activeElement:null;onMenu?.();setPlace(null);setAt({el,x,y,focus:active&&el.contains(active)?active:null});};
  useOverlay(!!at,()=>[menu.current],reason=>{close();if(reason==='escape')back();});
  React.useEffect(()=>{if(off&&at)close();},[off]);
  React.useEffect(()=>()=>clearTimeout(press.current.timer),[]);
  React.useLayoutEffect(()=>{
    if(!at||typeof window==='undefined')return;
    const update=()=>{const node=menu.current;if(!node)return;
      const r=at.x===undefined?at.el.getBoundingClientRect():null,x=r?r.left+12:at.x;
      const next=popoverPlace({left:x,right:x,width:0,top:r?r.top:at.y,bottom:r?r.bottom:at.y},{width:node.offsetWidth,height:Math.min(limit,Math.max(node.offsetHeight,node.scrollHeight))},{width:window.innerWidth,height:window.innerHeight},true);
      // like a system menu: one that would cross the window's right edge opens to the left of the pointer instead.
      if(x+node.offsetWidth>window.innerWidth-8&&x-node.offsetWidth>=8)next.left=Math.round(x-node.offsetWidth);
      if(node.style.visibility!=='hidden'){node.style.left=next.left+'px';node.style.top=next.top+'px';}
      setPlace(p=>p&&p.top===next.top&&p.left===next.left&&p.maxHeight===next.maxHeight?p:next);};
    const scrolled=event=>{if(!menu.current?.contains?.(event.target))close();};
    const unwatch=watchMenu(menu.current,update);
    update();window.addEventListener('resize',update);window.addEventListener('scroll',scrolled,true);
    return()=>{unwatch();window.removeEventListener('resize',update);window.removeEventListener('scroll',scrolled,true);};
  },[at]);
  const placed=!!place;
  React.useEffect(()=>{if(placed)menu.current?.querySelector?.('button:not(:disabled),input')?.focus?.({preventScroll:true});},[placed]);
  const clear=()=>{clearTimeout(press.current.timer);press.current.timer=0;};
  const target=off?{}:{'data-hold-menu':true,
    // A touch browser may answer a long press itself with contextmenu (and cancel the pointer): that is the same long press
    // — it opens the menu once, whichever comes first, and the click that may follow is swallowed.
    onContextMenu:event=>{event.preventDefault();event.stopPropagation();const p=press.current;
      if(p.touch&&event.nativeEvent?.isTrusted!==false){if(p.fired)return;clear();p.fired=true;}
      open(event.currentTarget,event.clientX,event.clientY);},
    onKeyDown:event=>{if(!menuKey(event))return;event.preventDefault();event.stopPropagation();open(event.currentTarget);},
    onPointerDown:event=>{const p=press.current;p.touch=event.pointerType==='touch';p.fired=false;clear();if(!hold||!p.touch)return;
      const el=event.currentTarget;p.x=event.clientX;p.y=event.clientY;
      p.timer=setTimeout(()=>{p.timer=0;p.fired=true;p.held=true;window.getSelection?.()?.removeAllRanges?.();globalThis.navigator?.vibrate?.(10);open(el,p.x,p.y);},MENU_HOLD_MS);},
    onPointerMove:event=>{const p=press.current;if(p.timer&&Math.hypot(event.clientX-p.x,event.clientY-p.y)>MENU_HOLD_SLOP)clear();},
    onPointerUp:clear,onPointerCancel:clear,
    onClickCapture:event=>{if(!press.current.fired)return;press.current.fired=false;event.preventDefault();event.stopPropagation();}};
  const trigger=off?{}:{'aria-haspopup':'menu','aria-expanded':!!at,'aria-keyshortcuts':'Shift+F10 ContextMenu'};
  const keys=event=>{event.stopPropagation();
    if(event.key==='Escape'){event.preventDefault();close();back();return;}
    if((event.key!=='ArrowDown'&&event.key!=='ArrowUp')||event.target?.closest?.('input,textarea'))return;
    const items=[...menu.current.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement);
    if(!items.length)return;event.preventDefault();items[(i+(event.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();};
  const stop=event=>event.stopPropagation();
  // The finger that held the menu open lifts over it: the click that lift may make is not a choice of an item.
  // (a press that starts in the menu is a real choice).
  const lifted=event=>{if(!press.current.held)return;event.preventDefault();event.stopPropagation();};
  const layer=at&&!off&&h(TopLayer,null,h('div',{className:'ap-popover-anchor is-floating',onClick:stop,onClickCapture:lifted,onPointerDown:event=>{press.current.held=false;stop(event);},onContextMenu:event=>{event.preventDefault();stop(event);},onKeyDown:keys},
    h('div',{ref:menu,className:'ap-popover is-floating ap-context-menu',role:'menu','aria-label':label,'data-placement':place?.up?'top':'bottom','data-pop-open':placed?'true':undefined,
      style:place?{top:place.top+'px',left:place.left+'px',maxHeight:Math.min(limit,place.maxHeight)+'px'}:{top:'0px',left:'0px',visibility:'hidden'}},content(close))));
  return {target,trigger,layer,show:el=>{if(!off)open(el);}};
}
// Props of one element from several sources (a row's reorder and its menu): handlers of the same event run in turn.
function mergeProps(...list) {
  const out={};
  for(const props of list)for(const [key,value] of Object.entries(props||{})){
    const prev=out[key];out[key]=typeof prev==='function'&&typeof value==='function'&&/^on[A-Z]/.test(key)?event=>{prev(event);value(event);}:value;}
  return out;
}
function MenuItem({onClick,disabled,title,danger,children}) { const modern=typeof tavernModernUi!=='undefined'&&tavernModernUi?.workbenches?.AssetPackPrimitives; if(modern?.PackMenuItemUi)return h(modern.PackMenuItemUi,{onClick,disabled,title,danger},children); return h('button',{type:'button',role:'menuitem',className:'ap-menu-item'+(danger?' is-danger':''),disabled,title,onClick},children); }
// 删除 asks first unless 「以后不再显示」 was ticked for that kind of confirmation. Asset and host dialogs share hiddenConfirms.
// askDelete shows `spec` (a ConfirmDialog's props) or runs at once; a failure then goes to `onError` (the dialog would have shown it).
const askDelete=(ask,kind,spec,run,onError)=>hiddenConfirms.has(kind)?Promise.resolve().then(run).catch(e=>onError?onError(errorText(e)):Promise.reject(e)):ask({...spec,hide:kind,onConfirm:run});
// 「以后不再显示」 — the first item of a confirmation's action row (bottom left); the caller stores it on confirm, never on tick.
function HideCheck({checked,disabled,onToggle}) {
  const modern=typeof tavernModernUi!=='undefined'&&tavernModernUi?.workbenches?.AssetPackPrimitives;
  if(modern?.PackHideCheckUi)return h(modern.PackHideCheckUi,{checked,disabled,onToggle,label:(globalThis.__dshTavernT?.("common.11cfb160") ?? "以后不再显示")});
  return h('button',{type:'button',role:'checkbox','aria-checked':checked,className:'ap-check-row ap-confirm-hide',disabled,onClick:onToggle},
    h('span',{className:'ap-check-mark','aria-hidden':true},checked&&h(Glyph,{name:'check'})),h('span',null,(globalThis.__dshTavernT?.("common.11cfb160") ?? "以后不再显示")));
}
function ConfirmDialog({title,body,extra,confirmLabel,danger,hide,onConfirm,onClose,children}) {
  const [busy,setBusy]=React.useState(false),[muted,setMuted]=React.useState(false),[error,setError]=React.useState(''),[uncertain,setUncertain]=React.useState(false);
  async function run(){setBusy(true);setError('');let timer;
    // A pack write can outlive its response. Stop waiting, not the transaction; never offer a blind retry.
    try{if(hide&&muted)hiddenConfirms.hide(hide);await Promise.race([Promise.resolve().then(onConfirm),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error((globalThis.__dshTavernT?.("assetPackWidgets.8c1f9f35") ?? "操作超时：素材包服务未及时返回，结果尚未确认；请关闭此提示并重新打开素材包检查，勿重复删除。")),{code:'CONFIRM_TIMEOUT'})),8000);})]);onClose();}
    catch(e){setError(errorText(e));setUncertain(e?.code==='CONFIRM_TIMEOUT');setBusy(false);}finally{clearTimeout(timer);}}
  const modern=typeof tavernModernUi!=='undefined'&&tavernModernUi?.workbenches?.AssetPackPrimitives;
  if(modern?.PackConfirmBodyUi)return h(Modal,{title,onClose,busy,closable:false,className:'ap-confirm'},h(modern.PackConfirmBodyUi,{
    body,extra,error,hideControl:hide&&h(HideCheck,{checked:muted,disabled:busy,onToggle:()=>setMuted(v=>!v)}),busy,
    busyLabel:(globalThis.__dshTavernT?.("common.ce9fd54c") ?? "正在处理…"),uncertain,
    cancelLabel:uncertain?(globalThis.__dshTavernT?.("assetPackWidgets.5abfc1f8") ?? "关闭并检查"):(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"),
    confirmLabel,danger,onClose,onConfirm:run},children));
  return h(Modal,{title,onClose,busy,closable:false,className:'ap-confirm'},
    h('p',null,body),extra&&h('p',{className:'ap-confirm-extra'},extra),children,
    error&&h('p',{className:'ap-alert',role:'alert'},error),
    h(Actions,null,hide&&h(HideCheck,{checked:muted,disabled:busy,onToggle:()=>setMuted(v=>!v)}),busy&&h('span',{className:'ap-busy'},h(Spinner),(globalThis.__dshTavernT?.("common.ce9fd54c") ?? "正在处理…")),h(Button,{disabled:busy,onClick:onClose},uncertain?(globalThis.__dshTavernT?.("assetPackWidgets.5abfc1f8") ?? "关闭并检查"):(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),h(Button,{className:danger?'ap-danger-text':'',disabled:busy||uncertain,onClick:run},confirmLabel)));
}
