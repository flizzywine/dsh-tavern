// Generated from dsh-presentation-protocol by build.mjs; do not edit.
'use strict';
// The part of the stage skin contract the client reads: built-in skins and the helpers that turn an already-validated
// document into what the stage draws. The validator (validateStageSkin and every shape it checks) lives in stage-skin.cjs,
// which the host runs once when a skin enters (install, import, load); the client never bundles it.

const STAGE_PORTRAIT_SOURCES = Object.freeze(['sprite','avatar','bust']);
// The declared source as the order the stage walks: avatar = [avatar], bust = [bust, avatar] (as before lists existed).
function stageSkinPortraitOrder(portrait) {
    const source = portrait?.source;
    return Array.isArray(source) ? [...source] : source === 'bust' ? ['bust','avatar'] : ['avatar'];
}
function skinLuminance(color) {
    const rgb = [1,3,5].map(i => parseInt(color.slice(i,i+2),16)/255).map(v => v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4);
    return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
}
function skinContrast(a,b) {const x=skinLuminance(a),y=skinLuminance(b); return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);}
// devices (skin-interface.md §13.2): a skin's last-resort override per device side - mobile (phones) or pc (tablets and
// desktops), galDeviceSkinSide - as a partial document merged over the skin: objects key by key, arrays and values
// replaced, null removes the key. Each merged side is validated as a whole skin (validateStageSkin).
function stageSkinMerge(base, patch) {
    const merged={...base};
    for (const [key,value] of Object.entries(patch)) {
        if (value === null) delete merged[key];
        else merged[key]=value && typeof value === 'object' && !Array.isArray(value) && merged[key] && typeof merged[key] === 'object' && !Array.isArray(merged[key]) ? stageSkinMerge(merged[key],value) : value;
    }
    return merged;
}
function stageSkinForDevice(value, side) {
    if (!value?.devices) return value;
    const {devices,...document}=value;
    return devices[side] ? stageSkinMerge(document,devices[side]) : document;
}
function stageSkinAppearance(value, level = value.levels?.default) {
    const {levels,overlay,...appearance}=value;
    if (!levels) return appearance;
    const selected=levels[level];
    if (!selected) throw Object.assign(new Error('Skin level is not declared'),{code:'INVALID_SKIN_LEVEL'});
    if (selected.look === 'theme') return null;
    for (const key of ['textbox','nameplate','font','textStyle','textFx','cursor','quickMenu','sfx','photosensitive','ui']) if (Object.hasOwn(selected,key)) appearance[key]=selected[key];
    return appearance;
}
// The images of the drawn overlays (art.menu / art.backlog / art.config / art.confirm) and of the voice controls (art.voice).
function stageSkinScreenFiles(art) {
    const placed=item => item ? [item.image,item.focus] : [], b=art?.backlog, c=art?.config, m=art?.menu, k=art?.confirm, g=art?.gallery;
    return [...new Set([...(m ? [m.sheet,m.frame?.image,...Object.values(m.rows?.images || {}),m.rows?.cursor?.image,...['title','info','keys'].flatMap(key => [m[key]?.image,m[key]?.rule?.image]),
            ...Object.values(m.tiles?.art || {}).flatMap(tile => [tile.image,tile.focus]),m.tiles?.plain,m.tiles?.plainFocus,m.tiles?.hover?.image,m.tiles?.groups?.plate,m.tiles?.groups?.rule,m.tiles?.groups?.card?.image,m.tiles?.panel?.image,m.signal?.image,m.signal?.alert,
            m.narrow?.sheet,...Object.values(m.narrow?.rows?.images || {}),...Object.values(m.narrow?.rows?.icons || {})] : []),
        ...(k ? [k.band,k.top,k.bottom,k.button.plain,k.button.focus,k.button.primary?.plain,k.button.primary?.focus,k.button.cancel?.plain,k.button.cancel?.focus,k.label?.image] : []),
        ...(g ? [g.ground,g.panel?.image,g.head?.image,g.cell?.plain,g.cell?.focus,g.close?.plain,g.close?.focus] : []),
        ...(b ? [b.sheet,b.hover?.image,...placed(b.title),...placed(b.close),...(b.clip ? [...placed(b.clip),b.clip.on] : []),...placed(b.help),...(b.hidden ? [...placed(b.hidden),b.hidden.on] : []),...(b.latest ? placed(b.latest) : []),...(b.decor || []).map(item => item.image),...placed(b.name?.frame),...placed(b.name?.rule),b.scrollbar?.track,b.scrollbar?.thumb,...Object.values(b.badges || {}),
            ...Object.values(b.plates || {}).flatMap(plate => plate.images.map(item => item.image)),b.avatar?.mask,b.avatar?.frame,b.avatar?.placeholder?.image,b.roll?.image] : []),
        ...(c ? [c.sheet,...placed(c.title),...placed(c.close),c.tabs?.images.plain,c.tabs?.images.on,c.focus,...Object.values(c.slider || {}),...Object.values(c.toggle || {}),c.select?.plain,c.select?.focus] : []),
        ...Object.values(art?.voice || {}),...(art?.voice?.waves || [])].filter(value => typeof value === 'string'))];
}
// A playable slot's image file (skinPlayable): the image itself or its {image, frames}.image.
function stageSkinImageOf(value) {return value && typeof value === 'object' ? value.image : value;}
// A slice's edges (skinSlice): the array itself or its {edges}.
function stageSkinSliceEdges(value) {return Array.isArray(value) ? value : value?.edges;}
// built-in skin ids preserve the existing layout selectors, not a second theme preference.
const BUILTIN_STAGE_SKINS = Object.freeze(Object.fromEntries([
    ['classic','经典','沉静的深色阅读舞台','#0c0a14','#f5f2fa','#bcb8c6','#e9e4f3','neo-xihei-screen'],
    // 显像管 phosphor tube: tight 4px glass corners and a dim phosphor rule.
    ['crt','显像管','深夜绿色荧光的显像管屏幕','#06110c','#c8f5d2','#7fbf95','#4dff88','neo-xihei-screen',4,'#1d5a33'],
    // 千禧晴空 Frutiger Aero: sky glass, Aero blue, a pale sky-white scrim
    // behind full sheets (optional 11th item: the ui.veil scene dimmer). No stage font: the stage falls back to the
    // system 微软雅黑 / Segoe UI stack of its era (stage fonts).
    ['aero','千禧晴空','晴朗午后的千禧年玻璃与天空','#f2f9ff','#0e2c48','#3b5f80','#0a5fae',null,16,'#8fbde3',{color:'#d4ebfb',opacity:.55}]
].map(([id,label,directorNote,bg,fg,fgMuted,accent,stage,radius=10,border=fgMuted,veil]) => [id,{schema:'dsh.skin/1',id,label,
    textbox:{paint:{bg,fg,fgMuted,accent,onAccent:bg,border},shape:{radius}},
    // Film subtitles stay 新晰黑 in every built-in (migrated from the old per-theme table).
    nameplate:{shape:'plain',paint:{bg,fg}},font:{...(stage ? {body:stage} : {}),film:'neo-xihei-screen'},textFx:{reveal:'type'},
    ui:{bg,fg,fgMuted,accent,onAccent:bg,border,radius,...(veil ? {veil} : {})}}])));
if (typeof module !== 'undefined' && typeof window === 'undefined' && module.exports) module.exports = {STAGE_PORTRAIT_SOURCES,stageSkinPortraitOrder,skinLuminance,skinContrast,stageSkinMerge,stageSkinForDevice,stageSkinAppearance,stageSkinScreenFiles,stageSkinImageOf,stageSkinSliceEdges,BUILTIN_STAGE_SKINS};
