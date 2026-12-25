// 卡片页面 (stage card pages): the card's extensions.dsh_tavern.pages, opened over the stage by a shortcut letter, a menu
// row or a showOn event (the old status panel is the page with id 'status'). The engine gives only the way in, the
// sheet and one small facade; the page's html draws everything inside.
// Each page frame is the core's message-frame lifecycle (createCardFrame → createTavernMessageFrameLifecycle): the same
// document, Helper and trust model as text-mode card HTML. A trusted session (tavernRuntimePolicy.trustedCardMode) gets
// a same-origin frame with no sandbox attribute, an untrusted one sandbox="allow-scripts"; the Helper context is the
// live view's tavernHelper, so send, generate, triggerSlash, variables, MVU and worldbook work as in a message.
// The stage adds only window.DshCardPage (a short prelude talking to this host by postMessage; a message counts only
// when its source is one of this page's iframe windows):
//   page; data() → {ledger, figures:[{name, emotion?, avatar}], theme, card:{name}, saved, entry}; onData(fn) → its unsubscribe;
//   (entry: the page stands in for this stage entry - a showOn page opened by entering the stage - not one opened in play);
//   onCloseRequest(fn) → its unsubscribe (closeControl 'page': Esc, the page's shortcut and the backdrop ask the page,
//   which goes back inside itself or calls close(); with no listener the request closes, as without the declaration);
//   close(); open(id) another page; openSettings() the stage's 设置; fillInput(text, {key}) adds to the stage's 自由输入 after what is there (never sends; the same key replaces its earlier piece);
//   asset({kind, id, variant?, file?, size?}) → Promise<blob: URL> of a file of the card's own bound packs; assets(kind);
//   the title-screen actions, each the stage's or core's existing way: newGame() on a saved chat (it has a player message)
//   the card's 游戏准备 for another chat after the core confirm, on an unsaved one the card's
//   游戏准备 when it has one (the game made there replaces this chat), else starts this chat as continueGame(); continueGame() closes the page and reading goes on where it is
//   (on an entry page close() is 返回主页面 instead: closing a title page is not entering),
//   openGallery() 回想 and openBacklog() 履历 over the page (a jump from the 履历 enters the stage there), exit() 返回主页面;
//   title(text) the sheet's title line while the page is open (a sheet about one figure
//   names it in the title, not in a heading of its own under it); '' gives the declared label back; at most 60 characters;
//   title(text, {menu, selected}) makes that line a switch among a few views (a sheet with one figure per view): menu is
//   1-12 short texts, selected the index shown; with two or more the title gets a small arrow and opens the menu (mouse,
//   touch, keys), one line with the ×; a pick reaches onTitleMenu(fn) as fn({index, text}) and the page
//   calls title again with what it shows now; onTitleMenu(fn) → its unsubscribe;
//   sound(name) the move / confirm / open / close cue: the shown skin's own, else the engine's (ui-sfx.js); sound({kind:'sfx', id})
//   one of the card's own SE (its bound packs), played by the stage's SE player under the player's SE volume; a skin's
//   performance page sounds its skin's own instead: sound({skin: name}), one of the assets the skin lets it read;
//   toast(text, {type, tag}) a short line floating up over the stage (toasts.cjs push; it outlives the page).
//   In a game a card plugin plays on this stage (gameMode, the lease's game: reply-observer.js) the card's own pages also read
//   and drive it, as the game's HUD does: game() → {key, revision, busy, data} (data: the HUD's own data, the plugin's public
//   project()) or null; onGame(fn) → its unsubscribe, fn(game()) when the revision or busy changes or the game comes or goes;
//   advance(input) → the HUD's advance, rejected while busy and with the plugin's own reason when its rules refuse. A skin's
//   performance page (sandboxed, not the card's) has none of the three.
//   store.get(scope, key) / store.set(scope, key, value) the page's own small memory (pageStore below): scope 'save'
//   follows this chat (a game), 'card' this card across its games; set with null forgets the key.
//   Every action's Promise settles, so a page that disables its buttons while one
//   runs can enable them again. An element with data-dsh-sound sounds move on hover / focus and confirm on click.
// The data is the page's ledger sections (readCardPage), the declared figures' faces as data: URLs (useFaces) and the
// stage skin tokens (--gal-ui-*). It is read once on open and again, coalesced, after each session state signal.
function createStageStatusPanel({React, window, document, rpc, signals, themeTokens, colorScheme, sounds, sfx, confirm, newGame, startOpening, useFaces, useLiveView, createCardFrame, packService, fillInput, toast, findPluginPanel, PluginPanel, borrows, roundActions, leases = null, storage = () => window.localStorage}) {
const FACE_PX = 96;
let disposed = false;
const open = new Set(), faceData = new Map(), readers = new Map();
// Bounds for what a long session keeps: face data: URLs by count, page asset blobs by total bytes (oldest read first).
const FACE_CACHE_MAX = 128, BLOB_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const blobCache = new Map(); let blobBytes = 0;
const readPage = (sessionId, page, withHtml) => rpc('readCardPage', {sessionId, page, withHtml}, sessionId).then(result => result?.page || null);
const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const pageToken = () => 'card-page:' + Math.random().toString(36).slice(2) + Date.now().toString(36);
// the UI cues a page may sound (sound(name)): the skin palette's gesture cues
const PAGE_SOUNDS = new Set(['move', 'confirm', 'open', 'close']);
// what a performing page may ask (Performance below): read its data and files, sound, say it is done
const PERFORM_METHODS = new Set(['asset', 'assets', 'sound', 'close']);
// A page's small memory (store.get / store.set): a few JSON values per scope, kept on this machine (localStorage, as
// the stage keeps its per-chat BGM choice) - 'save' by the chat's session id, 'card' by the card's library path, shared
// by every page of that card. Checked here, where the page's request enters: a key of letters, digits, '_', '.', '-'
// (at most 64), a value of at most 4 KiB as JSON, at most 32 keys per scope.
const STORE_PREFIX = 'dsh-tavern:card-page-store:', STORE_KEY = /^[A-Za-z0-9_.-]{1,64}$/, STORE_VALUE_BYTES = 4096, STORE_KEYS = 32;
function pageStore(read) {
    const slot = (scope, owner) => STORE_PREFIX + scope + ':' + owner;
    const load = name => JSON.parse(read().getItem(name) || '{}');
    function where(args, owners) {
        const scope = args?.scope, key = args?.key;
        if (scope !== 'save' && scope !== 'card') throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.82102602") ?? "store 的范围只能是 save（这一局）或 card（这张卡）"));
        if (typeof key !== 'string' || !STORE_KEY.test(key)) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.5914cc21") ?? "store 的键只能用字母、数字、_ . -，最多 64 个字符"));
        if (!owners[scope]) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.d6948d36") ?? "页面还没读好，稍后再存取"));
        return {name: slot(scope, owners[scope]), key};
    }
    return {
        get(args, owners) { const {name, key} = where(args, owners); const value = load(name)[key]; return value === undefined ? null : value; },
        set(args, owners) {
            const {name, key} = where(args, owners), values = load(name), value = args.value;
            if (value === null || value === undefined) delete values[key];
            else {
                const json = JSON.stringify(value);
                if (json === undefined || new TextEncoder().encode(json).length > STORE_VALUE_BYTES) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.76e77569") ?? "store 的值要能写成 JSON，且不超过 4 KiB"));
                if (!(key in values) && Object.keys(values).length >= STORE_KEYS) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.61537fc6") ?? "store 每个范围最多 32 个键，先删掉不用的"));
                values[key] = JSON.parse(json);
            }
            if (Object.keys(values).length) read().setItem(name, JSON.stringify(values)); else read().removeItem(name);
            return {saved: true};
        }
    };
}
const store = pageStore(storage);
// The frame's turn: the latest assistant turn the Helper context knows (at least 1, as the status views use).
const latestTurn = helper => Math.max(1, ...Object.keys(helper?.turnMessageIds || {}).map(Number).filter(Number.isFinite));

// A face URL from the avatar cache (blob:) as a data: URL the page can keep and an untrusted frame could load.
function faceDataUrl(url) {
    if (/^data:/i.test(url)) return Promise.resolve(url);
    if (faceData.has(url)) { const kept = faceData.get(url); faceData.delete(url); faceData.set(url, kept); return kept; }
    if (!faceData.has(url)) faceData.set(url, window.fetch(url).then(response => response.blob()).then(blob => new Promise((resolve, reject) => {
        const reader = new window.FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    })).catch(error => { faceData.delete(url); throw error; }));
    while (faceData.size > FACE_CACHE_MAX) faceData.delete(faceData.keys().next().value);
    return faceData.get(url);
}

// The page's window.DshCardPage: the same object in a trusted and a sandboxed frame. Blobs arrive by postMessage and
// become the frame's own object URLs (a sandboxed frame cannot load the host's).
// The stage's scrollbar rule in the page's document (theme.css «stage scrollbars»): none, unless the skin declares
// scrollbars.page (its --fk-sb-page-* tokens on the host). :where() keeps it under the card's own CSS.
function cardPageScrollbars(style) {
    const token = name => style.getPropertyValue('--fk-sb-page-' + name).trim(), all = ':where(html,body,*)', thumb = token('thumb');
    if (!thumb) return all + '{scrollbar-width:none}' + all + '::-webkit-scrollbar{display:none}';
    const w = token('w'), track = token('track');
    return all + '::-webkit-scrollbar{width:' + w + ';height:' + w + ';background:' + track + '}' + all + '::-webkit-scrollbar-thumb{border-radius:' + w + ';background:' + thumb + '}'
        + all + '::-webkit-scrollbar-track,' + all + '::-webkit-scrollbar-corner{background:' + track + '}';
}
// owned (closeControl 'page'): Esc and the shortcut inside the page go to the host as 'escape' (a page over it closes
// first), and the host's close request reaches the page's onCloseRequest listeners.
// game: the game's snapshot (null: no game now) for a card's page; undefined for a skin's page, which gets no game methods.
function cardPagePrelude(token, page, snapshot, shortcut, scrollbars, owned, game) {
    const json = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    // On a touch screen a text field in the page is 16px: iOS zooms the whole page in when the player taps a smaller one and
    // never zooms back (the phone access page holds the host's own fields at 16px; its rule does not reach a card page's frame).
    const touchFields = '@media (pointer: coarse){input,textarea,select,[contenteditable]:not([contenteditable="false"]){font-size:16px!important}}';
    return '<style data-dsh-card-page>' + scrollbars + touchFields + '</style><script data-dsh-card-page>(function(){var token=' + json(token) + ',page=' + json(page) + ',data=' + json(snapshot) + ',game=' + json(game ?? null) + ',next=1,pending=Object.create(null),listeners=new Set(),gameListeners=new Set(),closers=new Set(),pickers=new Set(),assets=new Map();'
        + 'function copy(v){return JSON.parse(JSON.stringify(v));}'
        + 'function asset(ref){var key=JSON.stringify(ref||{});if(!assets.has(key)){var task=call("asset",ref||{}).then(function(blob){return URL.createObjectURL(blob);});task.catch(function(){assets.delete(key);});assets.set(key,task);}return assets.get(key);}'
        + (game === undefined ? '' : 'var gameplay=Object.freeze({read:function(){return game?copy(game):null;},subscribe:function(fn){if(typeof fn!=="function")throw new TypeError("onGame 需要一个函数");gameListeners.add(fn);return function(){gameListeners.delete(fn);};},advance:function(input){return call("advance",{input:input===undefined?null:input});}});')
        + 'function listAssets(kind){return call("assets",{kind:String(kind||"")});}'
        + 'var store=Object.freeze({get:function(scope,key){return call("storeGet",{scope:scope,key:key});},set:function(scope,key,value){return call("storeSet",{scope:scope,key:key,value:value===undefined?null:value});}});'
        + 'function setScene(scene){return call("setScene",{scene:scene});}'
        + 'function openPage(id){return call("open",{id:String(id==null?"":id)});}function openStagePanel(ref){return call("openPluginPanel",ref||{});}function closePage(){return call("close");}'
        + 'function cueSound(name){return call("sound",{name:String(name||"")});}function assetSound(ref){return call("sound",{ref:{kind:ref.kind,id:ref.id,variant:ref.variant,skin:ref.skin}});}'
        + 'function sound(name){return name&&typeof name==="object"?assetSound(name):cueSound(name);}'
        + 'function toast(text,options){var o=options||{};return call("toast",{text:String(text==null?"":text),type:o.type,tag:o.tag});}'
        + 'function call(method,args){return new Promise(function(resolve,reject){var id="p"+(next++);pending[id]={resolve:resolve,reject:reject};parent.postMessage({type:"dsh-card-page-call",token:token,requestId:id,method:method,args:args||{}},"*");});}'
        + 'addEventListener("message",function(event){var d=event.data;if(event.source!==parent||!d||d.token!==token)return;'
        + 'if(d.type==="dsh-card-page-data"){data=d.data;listeners.forEach(function(fn){try{fn(copy(data));}catch(error){console.error(error);}});return;}'
        + 'if(d.type==="dsh-card-page-game"){game=d.game;gameListeners.forEach(function(fn){try{fn(game?copy(game):null);}catch(error){console.error(error);}});return;}'
        + 'if(d.type==="dsh-card-page-title-menu"){pickers.forEach(function(fn){try{fn({index:d.index,text:d.text});}catch(error){console.error(error);}});return;}'
        + 'if(d.type==="dsh-card-page-close-request"){if(!closers.size){call("close");return;}closers.forEach(function(fn){try{fn();}catch(error){console.error(error);}});return;}'
        + (globalThis.__dshTavernT?.("stageStatusPanel.4ba959e5") ?? "if(d.type!==\"dsh-card-page-response\")return;var task=pending[d.requestId];if(!task)return;delete pending[d.requestId];if(d.ok)task.resolve(d.result);else task.reject(new Error(String(d.error||\"页面请求失败\")));});")
        + 'addEventListener("keydown",function(event){if(event.isComposing||event.repeat)return;var own=' + json(shortcut || '') + ';var target=event.composedPath?event.composedPath()[0]:event.target,editing=target&&(target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));if(event.key!=="Escape"&&(!own||event.key.toLowerCase()!==own||editing||event.ctrlKey||event.altKey||event.metaKey))return;event.preventDefault();call(' + json(owned ? 'escape' : 'close') + ');});'
        + 'function cue(event){var node=event.target&&event.target.closest?event.target.closest("[data-dsh-sound]"):null;if(!node||node.disabled||node.getAttribute("aria-disabled")==="true")return null;return node;}'
        + 'function hover(event){var node=cue(event);if(node&&!(event.relatedTarget&&node.contains(event.relatedTarget)))call("sound",{name:"move"}).catch(function(){});}'
        // A real pointer move fires mouseover and then mousemove in one dispatch; a page that appears under a resting pointer gets the mouseover alone, which is not a hover; focus sounds only right after a key press (a page focusing a button by script is silent).
        + 'var over=null;function pointerOver(event){over=event;setTimeout(function(){if(over===event)over=null;},0);}function pointerMoved(){if(over){var event=over;over=null;hover(event);}}'
        + 'addEventListener("mouseover",pointerOver);addEventListener("mousemove",pointerMoved,true);var keyAt=-1e9;addEventListener("keydown",function(){keyAt=performance.now();},true);addEventListener("focusin",function(event){if(performance.now()-keyAt<300)hover(event);});addEventListener("click",function(event){if(cue(event))call("sound",{name:"confirm"}).catch(function(){});},true);'
        + (globalThis.__dshTavernT?.("stageStatusPanel.97ea2728") ?? "window.DshCardPage=Object.freeze({page:page,data:function(){return copy(data);},onData:function(fn){if(typeof fn!==\"function\")throw new TypeError(\"onData 需要一个函数\");listeners.add(fn);return function(){listeners.delete(fn);};},")
        + (globalThis.__dshTavernT?.("stageStatusPanel.4dee9683") ?? "onCloseRequest:function(fn){if(typeof fn!==\"function\")throw new TypeError(\"onCloseRequest 需要一个函数\");closers.add(fn);return function(){closers.delete(fn);};},")
        + (globalThis.__dshTavernT?.("stageStatusPanel.2811f10f") ?? "onTitleMenu:function(fn){if(typeof fn!==\"function\")throw new TypeError(\"onTitleMenu 需要一个函数\");pickers.add(fn);return function(){pickers.delete(fn);};},")
        + (game === undefined ? '' : 'game:gameplay.read,onGame:gameplay.subscribe,advance:gameplay.advance,')
        + 'close:closePage,open:openPage,openSettings:function(){return call("settings");},'
        + 'fillInput:function(text,options){return call("fillInput",{text:String(text==null?"":text),key:String((options&&options.key)||"")});},assets:listAssets,'
        + 'openPluginPanel:openStagePanel,setScene:setScene,'
        + 'opening:function(userName){return call("opening",{userName:String(userName==null?"":userName)});},startGame:function(choice){return call("startGame",choice||{});},'
        + 'newGame:function(){return call("newGame");},continueGame:function(){return call("continue");},openGallery:function(){return call("gallery");},openBacklog:function(){return call("backlog");},exit:function(){return call("exit");},'
        + 'store:store,sound:sound,capabilities:Object.freeze({' + (snapshot.perform === undefined ? 'store:store,scene:Object.freeze({setScene:setScene}),' : '')
        + (game === undefined ? '' : snapshot.perform === undefined ? 'game:gameplay,' : 'game:Object.freeze({read:gameplay.read,subscribe:gameplay.subscribe}),')
        + 'toast:toast,navigation:Object.freeze({'  + (snapshot.perform === undefined ? 'openPage:openPage,openStagePanel:openStagePanel,' : '') + 'close:closePage}),'
        + 'theme:Object.freeze({snapshot:function(){return copy(data.theme);}}),sounds:Object.freeze({ui:function(name){return cueSound(name).then(function(result){return result.played;});},playAsset:assetSound}),assets:Object.freeze({get:asset,list:listAssets})}),toast:toast,title:function(text,options){var o=options||{};return call("title",{text:String(text==null?"":text),menu:o.menu,selected:o.selected});},'
        + 'asset:asset});})();<\/script>';
}

// A media file of the card's own packs by asset id: {kind, id, variant?} for an image (a background's variant, default
// its default), {kind:'videos', id, file?} for a file of a video bundle (default its entry; 'poster' its poster).
// The stage service locates it in the card's bound packs (locateCardPageAsset); the reader leases and fetches the file.
// One reader per session page for the client's lifetime: the page's preload and its later asset() calls share the blobs.
function assetReader(sessionId, page) {
    const key = sessionId + '\n' + page;
    if (!readers.has(key)) {
        // another session's readers (and their blobs) are not needed once this one reads
        for (const [other, reader] of readers) if (reader.sessionId !== sessionId) { readers.delete(other); reader.release(); }
        readers.set(key, createAssetReader(sessionId, page));
    }
    return readers.get(key);
}
const refKey = ref => JSON.stringify([ref?.kind, ref?.id, ref?.variant, ref?.file, ref?.size, ref?.skin]);
function createAssetReader(sessionId, page) {
    const blobs = new Map();
    const service = () => { const value = packService?.(); if (!value) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.1c2122e9") ?? "素材库尚未就绪")); return value; };
    async function locate(ref) {
        if (!ref || typeof ref.kind !== 'string' || typeof ref.id !== 'string') throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.0de63bdf") ?? "asset 需要 {kind, id}"));
        const result = await rpc('locateCardPageAsset', {sessionId, page, ref: {kind: ref.kind, id: ref.id, variant: ref.variant, file: ref.file, size: ref.size}}, sessionId);
        if (!result?.place) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageStatusPanel.9338b2a0", { p0: ref.kind, p1: ref.id }) : ('本卡的素材包里没有 ' + ref.kind + ' / ' + ref.id)));
        return result.place;
    }
    async function fetchBlob(place) {
        // a small image: the library's thumbnail route (webp, at most size px), no lease
        if (place.hash && place.size) {
            const response = await window.fetch('/api/dsh-asset-library/v2/thumbnail?v=2&packId=' + encodeURIComponent(place.packId) + '&hash=' + encodeURIComponent(place.hash) + '&size=' + place.size, {credentials: 'same-origin'});
            if (!response.ok) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrameLifecycle.b245f617", { p0: response.status }) : ('素材读取失败 ' + response.status)));
            return await response.blob();
        }
        const lease = place.hash ? await service().leaseMedia({packId: place.packId, hash: place.hash}) : await service().leaseBundle({packId: place.packId, bundleKey: place.bundleKey});
        try {
            let url = lease.url;
            if (!place.hash) {
                const marker = '/lease/' + encodeURIComponent(lease.ticket) + '/';
                url = url.slice(0, url.indexOf(marker) + marker.length) + String(place.file || '').split('/').map(encodeURIComponent).join('/');
            }
            const response = await window.fetch(url, {credentials: 'same-origin'});
            if (!response.ok) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrameLifecycle.b245f617", { p0: response.status }) : ('素材读取失败 ' + response.status)));
            return await response.blob();
        } finally { try { service().releaseLease(lease.ticket); } catch (_) {} }
    }
    // Each settled blob counts against the shared byte budget; past it the oldest blobs of any reader are dropped (a dropped
    // ref is simply fetched again on its next read).
    const remember = (ref, task) => {
        const key = refKey(ref), kept = task.catch(error => { if (blobs.get(key) === kept) blobs.delete(key); throw error; });
        blobs.set(key, kept);
        kept.then(blob => {
            if (blobs.get(key) !== kept) return;
            blobCache.set(kept, {size: blob?.size || 0, drop: () => blobs.delete(key)}); blobBytes += blob?.size || 0;
            while (blobBytes > BLOB_CACHE_MAX_BYTES && blobCache.size > 1) {
                const [oldest, entry] = blobCache.entries().next().value;
                blobCache.delete(oldest); blobBytes -= entry.size; entry.drop();
            }
        }, () => {});
        return kept;
    };
    const read = ref => blobs.get(refKey(ref)) || remember(ref, locate(ref).then(fetchBlob));
    // a preload row the page read already located: fetched now
    read.preload = ({ref, place}) => blobs.get(refKey(ref)) || remember(ref, fetchBlob(place));
    read.sessionId = sessionId;
    read.release = () => { for (const task of blobs.values()) { const entry = blobCache.get(task); if (entry) { blobCache.delete(task); blobBytes -= entry.size; } } blobs.clear(); };
    read.list = async kind => (await rpc('listCardPageAssets', {sessionId, page, kind}, sessionId))?.assets || [];
    return read;
}

// One open page: its frame lifecycle, the DshCardPage answers and the data feed. host() → the element the frames go into.
// onState({phase:'loading'|'ready'|'empty'|'error', label, size, figures, shown, error}) drives the sheet's own chrome
// (size 'full': the sheet fills the stage instead of the centred window). label / size: the page's declaration (usePages),
// what the sheet keeps until the read returns. shown: the lifecycle's visible document has loaded in its frame, so the page
// is on screen. onAction(kind, arg): 'open' (page id),
// 'settings', 'fill' (after fillInput(sessionId, text)), 'continue', 'gallery', 'backlog', 'exit' (newGame() on a saved chat leaves too, then asks the core).
// saved: the chat has a player message (usePages' fresh is false), so newGame() asks first; unsaved, newGame() is 'exit' into a replacing 游戏准备 or 'continue'.
// closeControl 'page': the page answers close requests itself; onEscape() is its Esc / shortcut (the Overlay decides
// whether it closes a page over this one or asks this page by requestClose()).
// perform: the cue of a performance (performCardPage below): the page shows in data().perform and may only read, sound and close.
// A skin performance can only read the skin media the caller supplied (name → data URL), never card assets.
function skinAssetReader(media = {}) {
    const unavailable = name => new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageStatusPanel.0e55f1df", { p0: name }) : ('皮肤没有素材「' + name + '」')));
    const read = async ref => {
        const name = String(ref?.skin ?? '');
        if (!Object.hasOwn(media, name)) throw unavailable(name);
        const response = await window.fetch(media[name]);
        if (!response.ok) throw unavailable(name);
        return response.blob();
    };
    read.list = () => Promise.resolve(Object.keys(media).map(name => ({skin: name})));
    return read;
}
// title(text, {menu, selected}): checked where the page's request enters; no menu is a plain title.
const TITLE_MENU_TEXT = (globalThis.__dshTavernT?.("stageStatusPanel.958823ec") ?? "title 的 menu 要写 1 到 12 项不空的文字（每项最多 60 字），selected 是正在看的那一项的序号（从 0 起），如 title(\"特工档案·小林\", {menu: [\"小林\", \"阿美\"], selected: 0})");
function titleMenuOf(menu, selected) {
    if (menu === undefined || menu === null) return null;
    if (!Array.isArray(menu) || !menu.length || menu.length > 12) throw new Error(TITLE_MENU_TEXT);
    const items = menu.map(item => typeof item === 'string' ? item.trim() : '');
    if (items.some(item => !item || item.length > 60) || !Number.isInteger(selected) || selected < 0 || selected >= items.length) throw new Error(TITLE_MENU_TEXT);
    return {items, selected};
}
// Only the public game projection crosses a surface boundary. The live lease owns the action and its rules.
function gameProjection(game) { return game ? {key:game.key, revision:game.revision, busy:game.busy === true, data:game.data} : null; }
const gameMark = game => game ? JSON.stringify([game.key, game.revision, game.busy]) : '';
// answered(game): the game after the action, as the lease's advance answers it, told before the action resolves.
async function advanceGame(game, input, answered) {
    if (!game) throw new Error('这一局没有在舞台上进行的玩法');
    if (game.busy) throw new Error('玩法正在推进，稍后再试');
    const after = await game.advance(input ?? null);
    if (answered && after && typeof after === 'object') answered(gameProjection(after));
    return true;
}
// The host PluginPanel admits only a stage panel registered for this card. Both its window and the full-stage reader
// get a view of the same session lease, not the lease or its private host methods. A closed panel drops its listeners.
function SessionPanel(props) {
    return React.createElement(PluginPanel, {...props, GameSurface:PanelGameSurface});
}
function PanelGameSurface({panel, input, admitted}) {
    const {gameId:sessionId, capabilities} = input;
    // Child render and layout precede the parent's layout on reveal. Read admission
    // from the actual panel registration, not the order in which React runs effects.
    const scope = React.useMemo(() => ({open: true, disposed: false, admitted, subscriptions: new Map()}), [sessionId, panel]);
    React.useLayoutEffect(() => {
        scope.disposed = false; scope.open = true;
        return () => {
            scope.open = false;
            scope.paused = gameMark(gameProjection(leases?.get(sessionId)?.game));
        };
    }, [scope]);
    // A focused editor can regain admission without a Suspense reveal. Each subscriber compares its last game mark.
    React.useLayoutEffect(() => {
        for (const notify of scope.subscriptions.values()) notify();
    }, [scope, admitted]);
    React.useEffect(() => () => {
        scope.disposed = true;
        for (const stop of scope.subscriptions.keys()) stop();
    }, [scope]);
    const game = React.useMemo(() => {
        const active = () => !scope.disposed && (scope.admitted ? scope.admitted() : scope.open);
        const current = () => active() ? leases?.get(sessionId)?.game : null;
        const read = () => copy(gameProjection(current()));
        return Object.freeze({read, advance: input => advanceGame(scope.open && current(), input), subscribe(fn) {
            if (typeof fn !== 'function') throw new TypeError('onGame 需要一个函数');
            if (scope.disposed || !leases) return () => {};
            let mark = scope.open ? gameMark(gameProjection(current())) : scope.paused;
            // A mounted editor can resubscribe during a permission check. Keep the
            // request local until the panel is admitted again.
            let off;
            const notify = () => {
                if (!scope.open || !active()) return;
                off ??= leases.subscribe(sessionId, notify);
                const next = gameProjection(current()), key = gameMark(next);
                if (mark === key) return;
                mark = key;
                try { fn(copy(next)); } catch (error) { window.console.error(error); }
            };
            if (active()) off = leases.subscribe(sessionId, notify);
            const stop = () => { if (scope.subscriptions.delete(stop)) off?.(); };
            scope.subscriptions.set(stop, notify);
            return stop;
        }});
    }, [scope, sessionId]);
    const available = React.useMemo(() => Object.freeze({...capabilities, game}), [capabilities, game]);
    return React.createElement(panel.render, {...input, capabilities:available});
}
function openCardPage({sessionId, page, label, size, shortcut, closeControl, saved, entry, openingPage, opening, perform, skinPage, trustedCardMode, helperContext, host, onClose, onEscape, onState, onAction, onPluginPanel, pluginPanelShowing}) {
    let closed = false, raw = null, shown = false, avatars = new Map(), theme = {}, helper = skinPage ? null : helperContext || null, phaseNow = 'loading', title = '', titleMenu = null;
    let inFlight = false, again = false, faceJob = 0, token = '', content = '', readAsset = null, heldFaces = null;
    let lifecycle = null, stopLifecycle = null, stopSignals = null, stopMessages = null, stopGame = null, gameSent = '', gameRevision = '';
    const frames = new Map(); // document token → {node, descriptor}
    // The game a card plugin plays on this session's stage (gameMode: its lease carries game; a written scene borrowed on the
    // stage carries none): what game() reads, the HUD's own values. A skin's page reads no game.
    const leasedGame = () => skinPage ? null : leases?.get(sessionId)?.game || null;
    const gameNow = () => gameProjection(leasedGame());
    const revisionMark = game => game ? JSON.stringify([game.key, game.revision]) : '';
    const postGame = (target, game) => { try { target.postMessage({type: 'dsh-card-page-game', token, game}, '*'); } catch (_) {} };
    // onGame: told when the revision or busy changes, or the game comes or goes; the lease is published on every render of the game's surface.
    // A new revision (or the game coming or going) is a data push too (onData, data() as it was): a page written for a story's
    // variables refreshes on onData and follows the game without a change of its own.
    // A page's own advance hears the game after it first (showGame with the answer), so game() is new when advance resolves.
    function pushGame() { showGame(gameNow()); }
    function showGame(game) {
        if (closed) return;
        const mark = gameMark(game);
        if (mark === gameSent) return;
        const moved = revisionMark(game) !== gameRevision;
        gameSent = mark; gameRevision = revisionMark(game);
        for (const target of windows()) postGame(target, game);
        if (moved) push();
    }
    // the page's own SE as object URLs of the host, made once per sound and revoked when the page closes
    const soundUrls = new Map();
    const soundUrl = ref => { const key = refKey(ref); if (!soundUrls.has(key)) soundUrls.set(key, readAsset(ref).then(blob => window.URL.createObjectURL(blob))); soundUrls.get(key).catch(() => soundUrls.delete(key)); return soundUrls.get(key); };
    const snapshot = () => ({
        ledger: copy(raw?.data?.ledger || {}),
        figures: (raw?.figures || []).map(figure => ({name: figure.name, ...(figure.emotion ? {emotion: figure.emotion} : {}), avatar: avatars.get(figure.name) || null})),
        theme: copy(theme), card: {name: String(raw?.card?.name || '')}, saved: saved === true, entry: entry === true,
        ...(perform !== undefined ? {perform: copy(perform)} : {})
    });
    const windows = () => [...frames.values()].map(item => item.node.contentWindow).filter(Boolean);
    const post = (target, value) => { try { target.postMessage({type: 'dsh-card-page-data', token, data: value}, '*'); } catch (_) {} };
    function push() {
        if (closed) return;
        const value = snapshot();
        for (const target of windows()) post(target, value);
    }
    function state(phase, extra) {
        phaseNow = phase;
        if (!closed) onState({phase, label: raw?.label || label || '', title, titleMenu, size: raw?.size || size || 'window', figures: raw?.figures || [], shown, ...extra});
    }
    async function answer(method, args) {
        if (perform !== undefined && !PERFORM_METHODS.has(method)) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageStatusPanel.2bb60495", { p0: String(method || '') }) : ('演出中的页面只能读取、播放声音和结束（close），不能 ' + String(method || ''))));
        if (pluginPanelShowing?.() && !['asset', 'assets', 'title', 'sound', 'toast', 'opening', 'storeGet', 'storeSet'].includes(method)) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.cdddaf18") ?? "请先关闭插件面板"));
        // advance(input): the HUD's own advance (the game's one check of input is the plugin's); refused while the game is busy
        if (method === 'advance') return advanceGame(leasedGame(), args?.input, showGame);
        if (method === 'storeGet') return store.get(args, {save: sessionId, card: raw?.card?.key});
        if (method === 'storeSet') return store.set(args, {save: sessionId, card: raw?.card?.key});
        if (method === 'title') {
            const next = String(args?.text ?? '').trim().slice(0, 60);
            titleMenu = titleMenuOf(args?.menu, args?.selected);
            title = next; state(phaseNow); return {title};
        }
        if (method === 'asset') return await readAsset(args);
        if (method === 'toast') {
            if (typeof toast !== 'function') throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.a27c6228") ?? "舞台提示不可用"));
            return toast(sessionId, {text: args?.text, type: args?.type, tag: args?.tag});
        }
        if (method === 'assets') return await readAsset.list(String(args?.kind || ''));
        if (method === 'openPluginPanel') {
            const {plugin, panelId: id} = args || {};
            if (typeof plugin !== 'string' || plugin.length > 160 || !plugin || typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id))
                throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.86a73fe8") ?? "openPluginPanel 需要插件名和面板 ID"));
            const panel = onPluginPanel && await findPluginPanel?.(sessionId, plugin, id);
            if (!panel || closed || !shown) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.8d021ab8") ?? "当前卡的舞台插件面板不可用"));
            onPluginPanel({plugin, id, title: panel.title, size: panel.size, ...(panel.stageReader ? {stageReader:true} : {})});
            return {opened: true};
        }
        // setScene({background?, time?, music?, cast?}): moves the game there as stage state of the latest round (插件换场景,
        // stage-plugin-scene.js); the player's own background and music switches stay as they are.
        if (method === 'setScene') return setScene(sessionId, args?.scene);
        if (method === 'fillInput') {
            if (typeof fillInput !== 'function') throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.92426ddb") ?? "舞台输入框不可用"));
            fillInput(sessionId, String(args?.text ?? ''), String(args?.key ?? ''));
            onAction('fill');
            return {filled: true};
        }
        if (method === 'close') { onClose(); return {closed: true}; }
        if (method === 'escape') { (onEscape || onClose)(); return {ok: true}; }
        if (method === 'open') { onAction('open', String(args?.id || '')); return {ok: true}; }
        if (method === 'settings') { onAction('settings'); return {ok: true}; }
        if (method === 'continue' || method === 'gallery' || method === 'backlog' || method === 'exit') { onAction(method); return {ok: true}; }
        if (method === 'opening' || method === 'startGame') {
            if (!opening) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.7b6fba4a") ?? "只有开局页能读取开局和开始游戏"));
            if (method === 'opening') return (await rpc('readCardOpening', {sessionId, page, userName: String(args?.userName ?? '')}, sessionId))?.opening || null;
            if (typeof startOpening !== 'function') throw new Error((globalThis.__dshTavernT?.("galStage.cfea20d7") ?? "开始游戏不可用"));
            const choice = args && typeof args === 'object' ? args : {};
            await startOpening(sessionId, {openingId: String(choice.openingId || ''), values: choice.values && typeof choice.values === 'object' ? choice.values : {}, withoutGreeting: choice.withoutGreeting === true});
            return {started: true};
        }
        if (method === 'newGame') {
            // a never-played chat of a card with an opening page is the new game: its opening page takes it from here
            if (saved !== true && openingPage) { onAction('open', openingPage); return {started: true}; }
            if (typeof newGame !== 'function') throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.91cd22d1") ?? "新游戏不可用"));
            // a never-played chat is the new game: with a 游戏准备 to fill the core opens it and the game made there
            // replaces this chat; with nothing to prepare this chat starts here (as 继续) - never a second chat
            if (saved !== true) {
                const preparing = await newGame(sessionId, {fresh: true});
                if (closed) return {started: false};
                onAction(preparing ? 'exit' : 'continue');
                return {started: true};
            }
            if (!(typeof confirm === 'function' && await confirm((globalThis.__dshTavernT?.("stageStatusPanel.579025b1") ?? "开始新游戏？\n\n当前这局会保留在游玩记录里，随时可以回来继续。"), {confirmText: (globalThis.__dshTavernT?.("sidebar.06f09c64") ?? "开始新游戏"), cancelText: (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")}))) return {started: false};
            if (closed) return {started: false};
            onAction('exit');
            newGame(sessionId);
            return {started: true};
        }
        if (method === 'sound') {
            // sound({kind:'sfx', id}): one of the card's own SE; on a skin's performance page sound({skin: name}): one of the
            // skin's assets it may read (readAsset). Played as the stage plays an SE (sfx.cjs: the SE slider, mute and
            // foreground rule), so a page never sounds past the player's settings.
            if (args?.ref) {
                const ref = args.ref;
                const sound = skinPage
                    ? typeof ref.skin === 'string' && ref.skin ? {skin: ref.skin} : null
                    : ref.kind === 'sfx' && typeof ref.id === 'string' && ref.id ? {kind: 'sfx', id: ref.id, variant: typeof ref.variant === 'string' ? ref.variant : undefined} : null;
                if (!sound) throw new Error(skinPage ? (globalThis.__dshTavernT?.("stageStatusPanel.5f424cd3") ?? "sound 播皮肤音效要写 {skin: \"素材键\"}") : (globalThis.__dshTavernT?.("stageStatusPanel.b4ec7824") ?? "sound 播本卡音效要写 {kind: \"sfx\", id}"));
                if (!sfx) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.01f2710f") ?? "舞台音效不可用"));
                const url = await soundUrl(sound);
                if (closed) return {played: false};
                const name = sound.skin || sound.id;
                void sfx.play(url, 'card-page:sfx:' + name, sound.skin ? {skin: name} : {kind: 'sfx', id: name}, undefined, 1, {name, trace: {reason: 'card-page'}});
                return {played: true};
            }
            const name = String(args?.name || '');
            if (!PAGE_SOUNDS.has(name)) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.de72c385") ?? "sound 只接受 move、confirm、open、close"));
            return {played: sounds?.play(name) === true};
        }
        throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageStatusPanel.52aa076b", { p0: String(method || '') }) : ('卡片页面不支持：' + String(method || ''))));
    }
    function receive(event) {
        const data = event?.data;
        if (closed || !data || data.type !== 'dsh-card-page-call' || data.token !== token || !windows().includes(event.source)) return;
        const source = event.source;
        answer(data.method, data.args).then(result => {
            if (!closed) source.postMessage({type: 'dsh-card-page-response', token, requestId: data.requestId, ok: true, result}, '*');
        }, error => {
            if (!closed) source.postMessage({type: 'dsh-card-page-response', token, requestId: data.requestId, ok: false, error: String(error?.message || error)}, '*');
        });
    }
    // The lifecycle's visible and pending documents, as retained message frames place them; the pending one stays hidden
    // until it reports ready.
    function reveal(item) {
        if (shown || !item.loaded || lifecycle?.snapshot().visibleDocument?.token !== item.descriptor.token) return;
        shown = true;
        state('ready');
    }
    function paint(snap) {
        const target = host();
        if (closed || !target) return;
        const wanted = [snap.visibleDocument, snap.pendingDocument].filter(Boolean);
        for (const [key, item] of frames) if (!wanted.some(value => value.token === key)) {
            item.descriptor.ref(null); item.node.remove(); frames.delete(key);
        }
        for (const descriptor of wanted) {
            let item = frames.get(descriptor.token);
            if (!item) {
                const node = document.createElement('iframe');
                node.className = 'fork-gal-status-frame';
                // the element's scheme is the document's (the host's light or dark), so a transparent page shows what is under it
                const scheme = colorScheme?.();
                if (scheme === 'light' || scheme === 'dark') node.style.colorScheme = scheme;
                const trusted = descriptor.trustedCardMode !== false;
                node.referrerPolicy = trusted ? 'strict-origin-when-cross-origin' : 'no-referrer';
                if (!trusted) node.setAttribute('sandbox', 'allow-scripts');
                node.srcdoc = descriptor.html;
                // A message posted while the document still loads is lost, and the html carries the data of its mount:
                // the loaded page gets the data as it is now (faces prepared meanwhile, a later read).
                node.addEventListener('load', () => {
                    if (closed) return;
                    if (node.contentWindow) { post(node.contentWindow, snapshot()); if (!skinPage) postGame(node.contentWindow, gameNow()); }
                    item.loaded = true;
                    reveal(item);
                });
                item = {node, descriptor, loaded: false};
                frames.set(descriptor.token, item);
                target.appendChild(node);
                descriptor.ref(node);
            }
            const hidden = descriptor === snap.pendingDocument;
            item.node.title = raw?.label || label || (globalThis.__dshTavernT?.("stageStatusPanel.06dfb846") ?? "页面");
            if (hidden) item.node.setAttribute('aria-hidden', 'true'); else item.node.removeAttribute('aria-hidden');
            Object.assign(item.node.style, hidden
                ? {position: 'absolute', inset: '0', opacity: '0', pointerEvents: 'none'}
                : {position: '', inset: '', opacity: '', pointerEvents: ''});
            if (!hidden) reveal(item);
        }
    }
    const frameProps = () => ({content, sessionId, turn: latestTurn(helper), partIndex: 0, panelId: (perform !== undefined ? 'stage-perform-' : 'stage-page-') + page,
        helperContext: helper || undefined, trustedCardMode: trustedCardMode !== false && !skinPage, eager: true, persistent: true,
        // the sheet sizes the frame (flex), so the page reports no height (frame-document hostSized)
        observeMvuView: false, runtimeReporting: true, hostSized: true});
    function mount(html) {
        const target = host();
        if (!target) return;
        token = pageToken();
        theme = themeTokens ? themeTokens(target) || {} : {};
        const game = skinPage ? undefined : gameNow();
        gameSent = gameMark(game); gameRevision = revisionMark(game);
        content = cardPagePrelude(token, page, snapshot(), shortcut, cardPageScrollbars(window.getComputedStyle(target)), closeControl === 'page', game) + html;
        window.addEventListener('message', receive);
        stopMessages = () => window.removeEventListener('message', receive);
        lifecycle = createCardFrame(frameProps());
        paint(lifecycle.snapshot());
        stopLifecycle = lifecycle.start(paint);
    }
    function refresh() {
        if (closed || !raw) return;
        if (inFlight) { again = true; return; }
        inFlight = true;
        Promise.resolve().then(() => readPage(sessionId, page, false)).then(next => {
            if (closed || !next) return;
            raw = {...raw, label: next.label || raw.label, figures: next.figures || [], data: next.data || {}, card: next.card || raw.card};
            push();
        }).catch(() => {}).finally(() => {
            inFlight = false;
            if (again && !closed) { again = false; refresh(); }
        });
    }
    async function load() {
        state('loading');
        try {
            if (skinPage) {
                if (typeof skinPage.html !== 'string' || !skinPage.html.trim()) { state('empty'); return; }
                raw = {label: page, size: 'full', figures: [], data: {}, card: {}};
                readAsset = skinAssetReader(skinPage.media);
                state('ready');
                mount(skinPage.html);
                return;
            }
            const result = await readPage(sessionId, page, true);
            if (closed) return;
            if (!result) { raw = null; state('empty'); return; }
            raw = {label: result.label || '', size: result.size || 'window', figures: result.figures || [], data: result.data || {}, card: result.card || {}};
            readAsset = assetReader(sessionId, page);
            for (const row of result.preload || []) if (row?.place) readAsset.preload(row).catch(() => {});
            state('ready');
            mount(result.html);
            // faces handed over before the read finished
            if (heldFaces) current.setFaces(heldFaces);
            stopSignals = signals.subscribe(sessionId, refresh);
            stopGame = leases ? leases.subscribe(sessionId, pushGame) : null;
        } catch (error) {
            if (!closed) state('error', {error: String(error?.message || error || (globalThis.__dshTavernT?.("common.d9f607a2") ?? "读取失败"))});
        }
    }
    const current = {
        get frames() { return [...frames.values()].map(item => item.node); },
        // The live view's Helper context moved on: the lifecycle syncs it into the frame (or rebuilds when it appears).
        setHelper(next) {
            if (skinPage) return;
            helper = next || null;
            if (!closed && lifecycle) lifecycle.update(frameProps());
        },
        // faces: Map name → face URL (useFaces). Pushes once the new set is ready, if it changed anything.
        setFaces(faces) {
            heldFaces = faces;
            if (closed || !raw) return;
            const job = ++faceJob, entries = [...faces].filter(([name, url]) => url && raw.figures.some(figure => figure.name === name));
            Promise.all(entries.map(([name, url]) => faceDataUrl(url).then(data => [name, data], () => null))).then(list => {
                if (closed || job !== faceJob) return;
                const next = new Map(list.filter(Boolean));
                if (next.size === avatars.size && [...next].every(([name, data]) => avatars.get(name) === data)) return;
                avatars = next;
                push();
            });
        },
        retry() { if (!closed && !raw) void load(); },
        // the player picked a view in the title's menu: the shown document hears it (onTitleMenu) and retitles itself
        chooseTitle(index) {
            const item = frames.get(lifecycle?.snapshot().visibleDocument?.token);
            if (closed || !titleMenu || !item?.loaded || !item.node.contentWindow || !Number.isInteger(index) || !titleMenu.items[index]) return;
            item.node.contentWindow.postMessage({type: 'dsh-card-page-title-menu', token, index, text: titleMenu.items[index]}, '*');
        },
        // closeControl 'page': asks the shown document; false when none has loaded (the caller closes instead).
        requestClose() {
            const item = frames.get(lifecycle?.snapshot().visibleDocument?.token);
            if (closed || !item?.loaded || !item.node.contentWindow) return false;
            item.node.contentWindow.postMessage({type: 'dsh-card-page-close-request', token}, '*');
            return true;
        },
        dispose() {
            if (closed) return;
            closed = true;
            open.delete(current);
            const errors = [];
            for (const action of [() => stopSignals?.(), () => stopGame?.(), () => stopMessages?.(), () => stopLifecycle?.(),
                () => { for (const item of frames.values()) { item.descriptor.ref(null); item.node.remove(); } frames.clear(); },
                // a sound still ringing keeps its URL until the SE cap (sfx.cjs, 10.5 s) has ended it
                () => { const urls = [...soundUrls.values()]; soundUrls.clear(); if (urls.length) setTimeout(() => urls.forEach(task => task.then(url => window.URL.revokeObjectURL(url), () => {})), 11000); }]) {
                try { action(); } catch (error) { errors.push(error); }
            }
            if (errors.length) throw new AggregateError(errors, 'Stage card page cleanup failed');
        }
    };
    open.add(current);
    void load();
    return current;
}

// The card's pages for a session: {pages, fresh} (declarations without html; fresh: no player message yet), null (no
// pages, card mode or a failed read) or undefined while the read is out. One read per session.
function usePages(sessionId) {
    const [value, setValue] = React.useState(undefined);
    React.useEffect(() => {
        if (disposed || !sessionId) { setValue(null); return; }
        setValue(undefined);
        let active = true;
        Promise.resolve().then(() => rpc('readCardPages', {sessionId}, sessionId)).then(result => {
            if (active && !disposed) setValue(result?.pages?.length ? {
                pages: result.pages, fresh: result.fresh === true,
                ...(result.openingEndPage ? {openingEndPage: result.openingEndPage} : {})
            } : null);
        }, () => { if (active && !disposed) setValue(null); });
        return () => { active = false; };
    }, [sessionId]);
    return value;
}

// size / label: the declaration's (usePages), so a full-stage sheet opens full and the sheet names its page while it reads.
// A full sheet has no title bar: the card draws the whole scene, and only the close button floats over its corner
// (the label stays the dialog's accessible name; Esc and the backdrop still close it). Its close button is the stage's
// overlay icon button (the top bar's 返回主页面 ×, themes.css).
// entry: the page stands in for this stage entry (a title or opening page): it is drawn opaque from its first frame, with
// no fade and no 正在读取 note, so the stage never shows through while its document loads; onClose then leaves the stage.
// Until its document is on screen (shown) it draws no chrome either (data-bare: no title bar, no ×, no sheet border), only
// its opaque ground, and then the page appears at once (an empty or failed read gets the chrome back, to leave by).
// config / source: what useFaces needs to find the declared figures' faces.
// closeControl 'page' (a full page that closes itself): once its document shows, the sheet draws no ×, and Esc, the page's
// shortcut, the backdrop and right-click ask the page (requestClose → its onCloseRequest) instead of closing; covered
// (CONFIG, 回想 or 履历 opened over the page) keeps them closing that one first. Loading, empty and failed pages keep the ×.
// The `stage` a card plugin gets from the stage (its panel's render({stage}), its round action's run({stage})):
// borrow plays a written scene on this stage (故事里借舞台, lease-borrow.cjs), onStart closing what opened it;
// setScene moves the game there (插件换场景), as a card page's DshCardPage.setScene does.
function setScene(sessionId, scene) { return rpc('setStagePluginScene', {sessionId, scene}, sessionId); }
function pluginStage(sessionId, owner, onStart) {
    return Object.freeze({
        borrow: input => borrows ? borrows.borrow(sessionId, owner, input, {onStart}) : Promise.reject(new Error((globalThis.__dshTavernT?.("common.be428349") ?? "舞台没有打开"))),
        setScene: scene => setScene(sessionId, scene)
    });
}
// The title as a switch (title(text, {menu, selected}) with two or more views): the title and a small arrow are one button
// in the title line; it opens the views under it. Enter, Space or ↓ open it on the shown view, ↑ ↓ Home End move, Enter or
// Space pick, Esc closes it back on the title (escape.current is how the sheet's Esc asks it first), Tab or a press
// elsewhere closes it.
function TitleMenu({title, menu, onChoose, escape}) {
    const h = React.createElement, button = React.useRef(null), list = React.useRef(null);
    const [opened, setOpened] = React.useState(false);
    const items = () => [...(list.current?.querySelectorAll('[role="menuitemradio"]') || [])];
    const shut = focus => { setOpened(false); if (focus) button.current?.focus(); };
    escape.current = opened ? () => shut(true) : null;
    React.useEffect(() => {
        if (!opened) return;
        items()[menu.selected]?.focus();
        const away = event => { if (!button.current?.parentNode?.contains(event.target)) setOpened(false); };
        document.addEventListener('pointerdown', away, true);
        return () => document.removeEventListener('pointerdown', away, true);
    }, [opened]);
    const move = event => {
        const all = items(), at = all.indexOf(document.activeElement);
        const go = index => { event.preventDefault(); all[(index + all.length) % all.length]?.focus(); };
        if (event.key === 'ArrowDown') go(at + 1); else if (event.key === 'ArrowUp') go(at - 1);
        else if (event.key === 'Home') go(0); else if (event.key === 'End') go(all.length - 1);
        else if (event.key === 'Tab') setOpened(false);
    };
    return h('span', {className: 'fork-gal-status-switch'},
        h('button', {ref: button, type: 'button', className: 'fork-gal-status-title', 'aria-haspopup': 'menu', 'aria-expanded': String(opened),
            onClick: () => setOpened(!opened),
            onKeyDown: event => { if (!opened && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setOpened(true); } }},
            h('span', {className: 'fork-gal-status-title-text'}, title), h('i', {className: 'fork-gal-status-caret', 'aria-hidden': true})),
        opened ? h('div', {ref: list, className: 'fork-gal-status-menu', role: 'menu', 'aria-label': title, onKeyDown: move},
            ...menu.items.map((text, index) => h('button', {key: index, type: 'button', role: 'menuitemradio', tabIndex: -1, 'aria-checked': String(index === menu.selected),
                onClick: () => { shut(true); if (index !== menu.selected) onChoose(index); }}, text))) : null);
}
function Overlay({sessionId, capabilities, pageId, label: declaredLabel, shortcut, size, closeControl, covered, saved, entry, openingPage, opening, config, source, onClose, onAction, onStageReader}) {
    const h = React.createElement, root = React.useRef(null), body = React.useRef(null), panel = React.useRef(null);
    const close = React.useRef(onClose), act = React.useRef(onAction), coveredNow = React.useRef(covered), menuEscape = React.useRef(null);
    close.current = onClose; act.current = onAction; coveredNow.current = covered === true;
    const owned = closeControl === 'page';
    const [pluginPanel, setPluginPanel] = React.useState(null);
    const pluginNow = React.useRef(null);
    const request = () => {
        if (pluginNow.current && !coveredNow.current) {
            pluginNow.current = null;
            setPluginPanel(null);
            root.current?.focus();
        } else if (!owned || coveredNow.current || !panel.current?.requestClose()) close.current?.();
    };
    const live = useLiveView ? useLiveView(sessionId, 'card-page', [['tavernRuntimePolicy'], ['tavernHelper']]) : null;
    const ready = !useLiveView || Boolean(live?.view);
    const trusted = useLiveView ? live?.view?.tavernRuntimePolicy?.trustedCardMode !== false : true;
    const helper = live?.view?.tavernHelper || null, helperNow = React.useRef(helper);
    helperNow.current = helper;
    const [state, setState] = React.useState({phase: 'loading', label: declaredLabel || '', size: size || 'window', figures: [], shown: false});
    const facesNow = React.useRef(null);
    React.useEffect(() => {
        if (disposed || !ready) return;
        const current = openCardPage({sessionId, page: pageId, label: declaredLabel, size, shortcut, closeControl, saved: saved === true, entry: entry === true, openingPage, opening: opening === true, trustedCardMode: trusted, helperContext: helperNow.current, host: () => body.current,
            onClose: () => close.current?.(), onEscape: request, onState: setState, onAction: (kind, arg) => act.current?.(kind, arg),
            pluginPanelShowing: () => Boolean(pluginNow.current),
            onPluginPanel: PluginPanel ? selected => {
                if (coveredNow.current || pluginNow.current) throw new Error((globalThis.__dshTavernT?.("stageStatusPanel.b5b0b7c9") ?? "请先关闭当前舞台窗口"));
                if (selected.stageReader && onStageReader && !entry) { onStageReader(selected, pageId); return; }
                pluginNow.current = selected; setPluginPanel(selected); root.current?.focus();
            } : null});
        panel.current = current;
        if (facesNow.current) current.setFaces(facesNow.current);
        return () => { if (panel.current === current) panel.current = null; current.dispose(); };
    }, [sessionId, pageId, declaredLabel, size, shortcut, closeControl, saved, entry, openingPage, opening, ready, trusted, onStageReader]);
    React.useEffect(() => { panel.current?.setHelper(helper); }, [helper]);
    const names = state.figures.map(figure => figure.name);
    const faces = useFaces ? useFaces({config, sessionId, source, names, px: FACE_PX}) : new Map();
    const facesKey = JSON.stringify([...faces]);
    facesNow.current = faces;
    React.useEffect(() => { panel.current?.setFaces(faces); }, [facesKey]);
    React.useEffect(() => {
        const opener = document.activeElement;
        root.current?.focus();
        return () => { if (opener?.isConnected) opener.focus(); };
    }, []);
    React.useEffect(() => {
        // a page that closes itself takes its own shortcut here too, before the stage's keys close it
        const key = event => {
            const letter = owned && !pluginNow.current && shortcut && !event.repeat && !event.isComposing && !event.ctrlKey && !event.altKey && !event.metaKey && String(event.key).toLowerCase() === shortcut;
            if (event.key !== 'Escape' && !letter) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            // an open title menu closes first
            if (event.key === 'Escape' && menuEscape.current) { menuEscape.current(); return; }
            request();
        };
        window.addEventListener('keydown', key, true);
        return () => window.removeEventListener('keydown', key, true);
    }, []);
    // The plugin panel's `stage` (render({stage})): borrow plays a written scene on this stage (lease-borrow.cjs); the page
    // and its panel close once it starts, and the story page shows again when it ends.
    const panelStage = React.useMemo(() => pluginPanel ? pluginStage(sessionId, pluginPanel.plugin, () => close.current?.()) : undefined, [pluginPanel, sessionId]);
    const panelCaps = React.useMemo(() => Object.freeze({...capabilities, scene:panelStage}), [capabilities, panelStage]);
    const label = state.label || (globalThis.__dshTavernT?.("stageStatusPanel.06dfb846") ?? "页面");
    const title = pluginPanel?.title || state.title || label;
    const closeLabel = pluginPanel ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.7329a389", { p0: label }) : ('返回' + label)) : entry ? (globalThis.__dshTavernT?.("common.bd7fc5c2") ?? "返回主页面") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageStatusPanel.a1f5fed3", { p0: label }) : ('关闭' + label));
    const pageCloses = !pluginPanel && owned && state.shown && state.phase === 'ready';
    const displaySize = pluginPanel ? pluginPanel.size || 'window' : state.size;
    return h('div', {className: 'fork-gal-status', 'data-size': displaySize, 'data-page': pageId, 'data-entry-page': entry ? '' : undefined, 'data-plugin-panel': pluginPanel ? '' : undefined, 'data-close-control': pageCloses ? 'page' : undefined, 'data-bare': entry && !state.shown && (state.phase === 'loading' || state.phase === 'ready') ? '' : undefined, onClick: event => { event.stopPropagation(); if (event.target === event.currentTarget) request(); },
        onWheel: event => event.stopPropagation(), onContextMenu: event => { event.preventDefault(); event.stopPropagation(); request(); }},
        h('section', {ref: root, tabIndex: -1, className: 'fork-gal-status-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, 'data-phase': state.phase},
            // the empty first child: dsh-pocket's phone stylesheet otherwise takes a page-closed sheet whose body ends in 重试 for DSH's
            // settings dialog — the stopgap of Modal in src/client/asset-pack-ui.js (bug:asset-figure-dialog-phone), deleted with it.
            h('i', {hidden: true}),
            pageCloses ? null : h('header', {className: 'fork-gal-status-head'},
                displaySize === 'full' ? null : !pluginPanel && state.titleMenu?.items.length > 1
                    ? h(TitleMenu, {title, menu: state.titleMenu, escape: menuEscape, onChoose: index => panel.current?.chooseTitle(index)})
                    : h('b', {className: 'fork-gal-status-title'}, title),
                h('button', {type: 'button', className: 'fork-gal-status-close', title: closeLabel, 'aria-label': closeLabel, onClick: request},
                    h('svg', {viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true, focusable: 'false'}, h('path', {d: 'M7 7l10 10M17 7L7 17'})))),
            pluginPanel ? h('div', {className: 'fork-gal-status-plugin', onContextMenu: event => event.stopPropagation()},
                h(SessionPanel, {sessionId, capabilities:panelCaps, plugin:pluginPanel.plugin, id:pluginPanel.id, stagePageId:pageId, stage:panelStage})) : null,
            h('div', {ref: body, className: 'fork-gal-status-body', style:pluginPanel ? {display:'none'} : undefined},
                state.phase === 'loading' && !entry ? h('p', {className: 'fork-gal-status-note', role: 'status'}, (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageStatusPanel.e9de4928", { p0: label }) : ('正在读取' + label + '…'))) : null,
                state.phase === 'empty' ? h('p', {className: 'fork-gal-status-note'}, (globalThis.__dshTavernT?.("stageStatusPanel.925f633e") ?? "本卡没有这个页面")) : null,
                state.phase === 'error' ? h('p', {className: 'fork-gal-status-note', role: 'alert'}, (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageStatusPanel.bb82ae45", { p0: label }) : (label + '读取失败')),
                    h('button', {type: 'button', onClick: () => panel.current?.retry()}, (globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试"))) : null)));
}

// A card page performing a moment of the story (卡页面演出): a mod asks the stage (the overlay prop cardPage.perform,
// controller.cjs) and the card's own page plays it in the middle of the stage, over the scene and above the text box -
// no sheet, title or backdrop, and it takes no pointer, so the words stay readable. data().perform is {cue, calm}: the
// cue the mod gave, calm the CONFIG 减少动态 (show the end state, no motion); the page draws the part of itself the cue is about, plays it and calls close() when it is over.
// A click, Enter or Space anywhere on the stage asks the page (its onCloseRequest, as a page with closeControl 'page'):
// a page that listens decides - a long one shows everything at once on the first ask and closes on the next, or waits
// on its last frame until the player has read it; a page that does not listen closes at once (as a check's show). Esc
// always ends it. While it performs the page may only read (data, onData, asset, assets), sound and close.
// region: {bottom} px kept clear at the stage's bottom (the text box).
// onEnd(result): {done: true} when the page closed, {skipped: true} on Esc (or an ask before the page has loaded), {failed: message} when the page
// could not be read (the mod shows what it would have shown without it).
function Performance({sessionId, pageId, skinPage, cue, calm, region, onEnd}) {
    const h = React.createElement, body = React.useRef(null), end = React.useRef(onEnd);
    end.current = onEnd;
    const live = useLiveView ? useLiveView(sessionId, 'card-page', [['tavernRuntimePolicy'], ['tavernHelper']]) : null;
    const ready = !!skinPage || !useLiveView || Boolean(live?.view);
    const trusted = !skinPage && (!useLiveView || live?.view?.tavernRuntimePolicy?.trustedCardMode !== false);
    const helper = live?.view?.tavernHelper || null, helperNow = React.useRef(helper), panel = React.useRef(null);
    helperNow.current = helper;
    const [shown, setShown] = React.useState(false);
    React.useEffect(() => {
        if (disposed || !ready) return;
        let over = false;
        const finish = result => { if (!over) { over = true; end.current?.(result); } };
        const current = openCardPage({sessionId, page: pageId, skinPage, perform: {cue, calm: calm === true}, trustedCardMode: trusted, helperContext: helperNow.current, host: () => body.current,
            onClose: () => finish({done: true}), onAction: () => {},
            onState: next => {
                if (next.phase === 'empty') finish({failed: (skinPage ? (globalThis.__dshTavernT?.("stageStatusPanel.39dfa161") ?? "皮肤没有演出页面「") : (globalThis.__dshTavernT?.("stageStatusPanel.e2295579") ?? "本卡没有页面「")) + pageId + '」'});
                else if (next.phase === 'error') finish({failed: next.error || (globalThis.__dshTavernT?.("stageStatusPanel.cf6bd9ec") ?? "页面读取失败")});
                else if (next.shown) setShown(true);
            }});
        panel.current = current;
        const skip = event => {
            const key = event.type === 'keydown' ? event.key : '';
            if (event.type === 'keydown' && key !== 'Escape' && key !== 'Enter' && key !== ' ') return;
            // typing in the stage's input is not an ask
            const target = event.target;
            if (key !== 'Escape' && key && target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || ''))) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            // a held Enter or Space repeats: one press is one ask
            if (event.repeat) return;
            if (key === 'Escape' || !current.requestClose()) finish({skipped: true});
        };
        window.addEventListener('click', skip, true);
        window.addEventListener('keydown', skip, true);
        return () => {
            over = true;
            window.removeEventListener('click', skip, true);
            window.removeEventListener('keydown', skip, true);
            if (panel.current === current) panel.current = null;
            current.dispose();
        };
    }, [sessionId, pageId, skinPage, ready, trusted]);
    React.useEffect(() => { panel.current?.setHelper(helper); }, [helper]);
    return h('div', {className: 'fork-gal-page-perform', 'data-page': pageId, 'data-shown': shown ? '' : undefined,
        style: {bottom: Math.max(0, Math.round(region?.bottom || 0)) + 'px'}},
        h('div', {ref: body, className: 'fork-gal-page-perform-body'}));
}

// A card plugin's round-end button (registerPanel roundAction): once the latest round has been read (ready), each of the
// game's card plugins with one is asked in turn, roundAction({gameId, turn}); the first {label, run} is the button. Asked
// again for another round or reply (version); a throwing or slow plugin shows none. invoke() runs run({gameId, stage}).
const ROUND_ACTION_LABEL = 20;
function useRoundAction(sessionId, turn, version, ready) {
    const [found, setFound] = React.useState(null);
    const key = JSON.stringify([sessionId, turn, version]);
    React.useEffect(() => {
        if (!ready || typeof roundActions !== 'function') return;
        let live = true;
        (async () => {
            for (const entry of roundActions(sessionId)) {
                let value = null;
                try { value = await entry.roundAction({gameId: sessionId, turn}); }
                catch (error) { console.warn('插件 ' + entry.owner + ' 的 roundAction 出错了', error); continue; }
                if (!live) return;
                if (value === null || value === undefined) continue;
                const label = typeof value.label === 'string' ? value.label.trim() : '';
                if (!label || [...label].length > ROUND_ACTION_LABEL || typeof value.run !== 'function') {
                    console.warn('插件 ' + entry.owner + ' 的 roundAction 要返回 {label: 1–' + ROUND_ACTION_LABEL + ' 字, run: 函数} 或 null');
                    continue;
                }
                setFound({key, owner: entry.owner, label, run: value.run});
                return;
            }
            if (live) setFound(null);
        })();
        return () => { live = false; };
    }, [key, ready]);
    return React.useMemo(() => !ready || found?.key !== key ? null : {label: found.label, owner: found.owner,
        invoke: () => Promise.resolve().then(() => found.run({gameId: sessionId, stage: pluginStage(sessionId, found.owner)}))
            .catch(error => { console.warn('插件 ' + found.owner + ' 的按钮出错了', error); toast?.(sessionId, {text: String(error?.message || error).slice(0, 120), type: 'error'}); })}, [found, key, ready]);
}

return {usePages, Overlay, TitleMenu, Performance, PluginPanel:PluginPanel && SessionPanel, useRoundAction, open: openCardPage, dispose() {
    if (disposed) return;
    disposed = true;
    const errors = [];
    for (const current of [...open]) {
        try { current.dispose(); } catch (error) { errors.push(error); }
    }
    faceData.clear();
    readers.clear(); blobCache.clear(); blobBytes = 0;
    if (errors.length) throw new AggregateError(errors, 'Stage card page cleanup failed');
}};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageStatusPanel};
